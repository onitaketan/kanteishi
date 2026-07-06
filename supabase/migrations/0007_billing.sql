-- billing ドメイン (§11.2 / §14) — ポイント台帳
-- 原則: point_ledger は append-only の正本。wallets は照合用スナップショット。
-- 全変更は本ファイルの RPC(1トランザクション・行ロック・冪等)経由のみ。

create table wallets (
  user_id uuid primary key references users (id) on delete cascade,
  purchased_balance int not null default 0 check (purchased_balance >= 0),
  promo_balance int not null default 0 check (promo_balance >= 0),
  reserved int not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now()
);

create table point_ledger (
  id bigint generated always as identity primary key,
  wallet_id uuid not null references wallets (user_id),
  investigation_id uuid references investigations (id),
  type ledger_event_type not null,
  bucket point_bucket, -- PURCHASE/PROMO/ADJUST時の対象。RESERVE系は reservation 側に内訳
  amount int not null check (amount <> 0), -- available残高への符号付き増減(COMMITはreservedの消滅で0にしない: -amount)
  balance_purchased_after int not null,
  balance_promo_after int not null,
  reserved_after int not null,
  idempotency_key text not null unique,
  ref_type text, -- web_purchase / investigation / manual
  ref_id text,
  note text,
  created_at timestamptz not null default now()
);
create index point_ledger_wallet_idx on point_ledger (wallet_id, id desc);

-- §11.3: UPDATE/DELETE 禁止を DB レベルで強制
create or replace function forbid_ledger_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'point_ledger is append-only';
end;
$$;
create trigger point_ledger_no_update before update or delete on point_ledger
  for each row execute function forbid_ledger_mutation();

create table point_reservations (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references wallets (user_id),
  investigation_id uuid not null references investigations (id),
  amount int not null check (amount > 0),
  reserved_promo int not null default 0 check (reserved_promo >= 0),
  reserved_purchased int not null default 0 check (reserved_purchased >= 0),
  status text not null default 'held' check (status in ('held', 'committed', 'released', 'refunded')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (reserved_promo + reserved_purchased = amount),
  unique (investigation_id) -- 1調査=1予約(MVP)
);

-- Web決済(Stripe)。ネイティブ化時に store_purchases を並設する
create table point_products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique, -- 例: pack_500
  name text not null,
  points int not null check (points > 0),
  price_jpy int not null check (price_jpy > 0),
  stripe_price_id text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table web_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id),
  product_id uuid not null references point_products (id),
  stripe_session_id text not null unique, -- 二重付与防止 (§11.3)
  stripe_payment_intent text,
  amount_jpy int not null,
  points int not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'credited', 'failed', 'refunded')),
  created_at timestamptz not null default now(),
  credited_at timestamptz
);
create index web_purchases_user_idx on web_purchases (user_id, created_at desc);

-- ============================================================
-- RPC 群 — SECURITY DEFINER。service_role のみ実行可(API サーバー経由)。
-- 冪等: 同一 idempotency_key は既存結果を返す(エラーにしない)。
-- ============================================================

-- 内部共通: 台帳追記
create or replace function _ledger_append(
  p_wallet uuid, p_investigation uuid, p_type ledger_event_type, p_bucket point_bucket,
  p_amount int, p_key text, p_ref_type text, p_ref_id text, p_note text
) returns void language plpgsql as $$
declare w wallets%rowtype;
begin
  select * into w from wallets where user_id = p_wallet;
  insert into point_ledger (wallet_id, investigation_id, type, bucket, amount,
    balance_purchased_after, balance_promo_after, reserved_after,
    idempotency_key, ref_type, ref_id, note)
  values (p_wallet, p_investigation, p_type, p_bucket, p_amount,
    w.purchased_balance, w.promo_balance, w.reserved, p_key, p_ref_type, p_ref_id, p_note);
end;
$$;

-- ポイント付与(購入 or プロモ)
create or replace function wallet_credit(
  p_user uuid, p_amount int, p_bucket point_bucket, p_idempotency_key text,
  p_ref_type text default null, p_ref_id text default null, p_note text default null
) returns wallets
language plpgsql security definer set search_path = public as $$
declare w wallets%rowtype;
begin
  if p_amount <= 0 then raise exception 'credit amount must be positive'; end if;
  if exists (select 1 from point_ledger where idempotency_key = p_idempotency_key) then
    select * into w from wallets where user_id = p_user; return w;
  end if;

  insert into wallets (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into w from wallets where user_id = p_user for update;

  if p_bucket = 'purchased' then
    update wallets set purchased_balance = purchased_balance + p_amount, updated_at = now()
      where user_id = p_user;
  else
    update wallets set promo_balance = promo_balance + p_amount, updated_at = now()
      where user_id = p_user;
  end if;

  perform _ledger_append(p_user, null,
    case when p_bucket = 'purchased' then 'PURCHASE'::ledger_event_type else 'PROMO'::ledger_event_type end,
    p_bucket, p_amount, p_idempotency_key, p_ref_type, p_ref_id, p_note);
  select * into w from wallets where user_id = p_user;
  return w;
end;
$$;

-- RESERVE (§14.2): available→reserved。promo優先で内訳を保持
create or replace function wallet_reserve(
  p_user uuid, p_investigation uuid, p_amount int, p_idempotency_key text
) returns point_reservations
language plpgsql security definer set search_path = public as $$
declare
  w wallets%rowtype;
  r point_reservations%rowtype;
  v_from_promo int;
  v_from_purchased int;
begin
  if p_amount <= 0 then raise exception 'reserve amount must be positive'; end if;
  if exists (select 1 from point_ledger where idempotency_key = p_idempotency_key) then
    select * into r from point_reservations where investigation_id = p_investigation; return r;
  end if;

  select * into w from wallets where user_id = p_user for update;
  if not found then raise exception 'wallet not found'; end if;
  if w.purchased_balance + w.promo_balance < p_amount then
    raise exception 'INSUFFICIENT_BALANCE' using errcode = 'P0001';
  end if;

  v_from_promo := least(w.promo_balance, p_amount);
  v_from_purchased := p_amount - v_from_promo;

  update wallets set
    promo_balance = promo_balance - v_from_promo,
    purchased_balance = purchased_balance - v_from_purchased,
    reserved = reserved + p_amount,
    updated_at = now()
  where user_id = p_user;

  insert into point_reservations (wallet_id, investigation_id, amount, reserved_promo, reserved_purchased, expires_at)
  values (p_user, p_investigation, p_amount, v_from_promo, v_from_purchased, now() + interval '30 minutes')
  returning * into r;

  update investigations set status = 'reserved', updated_at = now() where id = p_investigation;
  perform _ledger_append(p_user, p_investigation, 'RESERVE', null, -p_amount, p_idempotency_key, 'investigation', p_investigation::text, null);
  return r;
end;
$$;

-- 内部共通: 予約解決(RELEASE / REFUND は残高へ戻す、COMMIT は消滅)
create or replace function _resolve_reservation(
  p_investigation uuid, p_event ledger_event_type, p_new_status text, p_idempotency_key text
) returns point_reservations
language plpgsql as $$
declare r point_reservations%rowtype;
begin
  if exists (select 1 from point_ledger where idempotency_key = p_idempotency_key) then
    select * into r from point_reservations where investigation_id = p_investigation; return r;
  end if;

  select * into r from point_reservations where investigation_id = p_investigation for update;
  if not found then raise exception 'reservation not found'; end if;
  if r.status <> 'held' then
    raise exception 'RESERVATION_ALREADY_RESOLVED (status=%)', r.status;
  end if;

  perform 1 from wallets where user_id = r.wallet_id for update;

  if p_event = 'COMMIT' then
    update wallets set reserved = reserved - r.amount, updated_at = now() where user_id = r.wallet_id;
    perform _ledger_append(r.wallet_id, r.investigation_id, 'COMMIT', null, -r.amount, p_idempotency_key, 'investigation', r.investigation_id::text, null);
  else -- RELEASE / REFUND: 内訳どおり残高へ戻す
    update wallets set
      reserved = reserved - r.amount,
      promo_balance = promo_balance + r.reserved_promo,
      purchased_balance = purchased_balance + r.reserved_purchased,
      updated_at = now()
    where user_id = r.wallet_id;
    perform _ledger_append(r.wallet_id, r.investigation_id, p_event, null, r.amount, p_idempotency_key, 'investigation', r.investigation_id::text, null);
  end if;

  update point_reservations set status = p_new_status, resolved_at = now() where id = r.id
    returning * into r;
  return r;
end;
$$;

-- COMMIT: レポート正常生成 → 確定消費(調査完了と同一トランザクションで呼ぶ)
create or replace function wallet_commit(p_investigation uuid, p_idempotency_key text)
returns point_reservations language plpgsql security definer set search_path = public as $$
begin
  return _resolve_reservation(p_investigation, 'COMMIT', 'committed', p_idempotency_key);
end;
$$;

-- RELEASE: 調査開始前取消
create or replace function wallet_release(p_investigation uuid, p_idempotency_key text)
returns point_reservations language plpgsql security definer set search_path = public as $$
begin
  return _resolve_reservation(p_investigation, 'RELEASE', 'released', p_idempotency_key);
end;
$$;

-- REFUND: システム障害で結果生成不能
create or replace function wallet_refund(p_investigation uuid, p_idempotency_key text)
returns point_reservations language plpgsql security definer set search_path = public as $$
begin
  return _resolve_reservation(p_investigation, 'REFUND', 'refunded', p_idempotency_key);
end;
$$;

-- 残高照合(§14.2/§17.1 課金整合性SLO): 台帳リプレイとスナップショットの一致検査
-- amount の符号規約(設計書§14.2の表記どおり):
--   PURCHASE/PROMO/ADJUST +X = available増 / RESERVE -X = available→reserved
--   RELEASE/REFUND +X = reserved→available / COMMIT -X = reservedの確定消費
create or replace function wallet_audit(p_user uuid)
returns table (consistent boolean, snapshot_available int, ledger_available int, snapshot_reserved int, ledger_reserved int)
language sql security definer set search_path = public as $$
  with l as (
    select
      coalesce(sum(case when type in ('PURCHASE', 'PROMO', 'ADJUST', 'RESERVE', 'RELEASE', 'REFUND') then amount else 0 end), 0)::int as avail,
      coalesce(sum(case when type in ('RESERVE', 'RELEASE', 'REFUND') then -amount when type = 'COMMIT' then amount else 0 end), 0)::int as resv
    from point_ledger where wallet_id = p_user
  )
  select
    (w.purchased_balance + w.promo_balance) = l.avail and w.reserved = l.resv,
    (w.purchased_balance + w.promo_balance),
    l.avail,
    w.reserved,
    l.resv
  from wallets w, l
  where w.user_id = p_user;
$$;

revoke all on function wallet_credit(uuid, int, point_bucket, text, text, text, text) from public, anon, authenticated;
revoke all on function wallet_reserve(uuid, uuid, int, text) from public, anon, authenticated;
revoke all on function wallet_commit(uuid, text) from public, anon, authenticated;
revoke all on function wallet_release(uuid, text) from public, anon, authenticated;
revoke all on function wallet_refund(uuid, text) from public, anon, authenticated;
revoke all on function wallet_audit(uuid) from public, anon, authenticated;
