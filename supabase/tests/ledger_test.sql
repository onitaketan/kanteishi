-- ポイント台帳RPCの結合テスト(§14.2 / FR-09)
-- 実行: psql -v ON_ERROR_STOP=1 -f ledger_test.sql (マイグレーション適用済みDB)
-- 全ケースを1トランザクション内で実行し、最後にロールバックするため本データを汚さない。
begin;

-- assert ヘルパ
create or replace function assert(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'ASSERTION FAILED: %', label;
  end if;
  raise notice 'ok: %', label;
end;
$$;

-- テストユーザー・調査データ
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001');
-- 0010 の自動プロビジョニングトリガーが users/wallets を作成済みの場合があるため冪等に
insert into users (id) values ('00000000-0000-0000-0000-000000000001') on conflict (id) do nothing;
insert into categories (id, code, name_ja) values ('00000000-0000-0000-0000-0000000000c1', 'whisky', 'ウイスキー');

insert into artifacts (id, owner_user_id, category_id)
  values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1');

insert into investigations (id, artifact_id, user_id, target_level, mode, quoted_points)
  values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a1',
          '00000000-0000-0000-0000-000000000001', 1, 'stepwise', 20);
insert into investigations (id, artifact_id, user_id, target_level, mode, quoted_points)
  values ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000a1',
          '00000000-0000-0000-0000-000000000001', 3, 'bulk', 120);
insert into investigations (id, artifact_id, user_id, target_level, mode, quoted_points)
  values ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000a1',
          '00000000-0000-0000-0000-000000000001', 2, 'stepwise', 40);

-- 1. 付与: プロモ50 + 購入200
select wallet_credit('00000000-0000-0000-0000-000000000001', 50, 'promo', 'k-promo-1', 'manual', null, '登録ボーナス');
select wallet_credit('00000000-0000-0000-0000-000000000001', 200, 'purchased', 'k-buy-1', 'web_purchase', 'wp_1', null);
select assert(
  (select purchased_balance = 200 and promo_balance = 50 and reserved = 0
     from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  '付与後残高 purchased=200 promo=50');

-- 2. 付与の冪等性: 同一キー再実行で残高不変
select wallet_credit('00000000-0000-0000-0000-000000000001', 200, 'purchased', 'k-buy-1');
select assert(
  (select purchased_balance = 200 from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  '同一idempotency_keyの二重付与なし');

-- 3. RESERVE: promo優先(50) + purchased(70) = 120
select wallet_reserve('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 120, 'k-res-e2');
select assert(
  (select purchased_balance = 130 and promo_balance = 0 and reserved = 120
     from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  'RESERVE 120: promo優先消費 purchased=130 promo=0 reserved=120');
select assert(
  (select reserved_promo = 50 and reserved_purchased = 70
     from point_reservations where investigation_id = '00000000-0000-0000-0000-0000000000e2'),
  '予約内訳 promo=50 purchased=70');

-- 4. RESERVEの冪等性
select wallet_reserve('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 120, 'k-res-e2');
select assert(
  (select reserved = 120 from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  '同一idempotency_keyの二重予約なし');

-- 5. 残高不足はエラー
do $$
begin
  begin
    perform wallet_reserve('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 500, 'k-res-fail');
    raise exception 'ASSERTION FAILED: 残高不足でも予約できてしまった';
  exception when others then
    if sqlerrm like '%INSUFFICIENT_BALANCE%' then
      raise notice 'ok: 残高不足はINSUFFICIENT_BALANCE';
    else
      raise;
    end if;
  end;
end;
$$;

-- 6. COMMIT: reserved 120 が確定消費(残高へ戻らない)
select wallet_commit('00000000-0000-0000-0000-0000000000e2', 'k-commit-e2');
select assert(
  (select purchased_balance = 130 and promo_balance = 0 and reserved = 0
     from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  'COMMIT後 purchased=130 reserved=0');

-- 7. 解決済み予約の再COMMITは冪等(同一キー)・別キーはエラー
select wallet_commit('00000000-0000-0000-0000-0000000000e2', 'k-commit-e2');
do $$
begin
  begin
    perform wallet_commit('00000000-0000-0000-0000-0000000000e2', 'k-commit-e2-again');
    raise exception 'ASSERTION FAILED: 解決済み予約を別キーで再COMMITできてしまった';
  exception when others then
    if sqlerrm like '%RESERVATION_ALREADY_RESOLVED%' then
      raise notice 'ok: 解決済み予約の再処理は拒否';
    else raise;
    end if;
  end;
end;
$$;

-- 8. RELEASE: 開始前取消で全額戻る(内訳どおり)
select wallet_reserve('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 20, 'k-res-e1');
select wallet_release('00000000-0000-0000-0000-0000000000e1', 'k-rel-e1');
select assert(
  (select purchased_balance = 130 and promo_balance = 0 and reserved = 0
     from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  'RELEASE後に全額復帰');

-- 9. REFUND: システム障害時の自動返却
select wallet_reserve('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e3', 40, 'k-res-e3');
select wallet_refund('00000000-0000-0000-0000-0000000000e3', 'k-ref-e3');
select assert(
  (select purchased_balance = 130 and reserved = 0
     from wallets where user_id = '00000000-0000-0000-0000-000000000001'),
  'REFUND後に全額復帰');

-- 10. 台帳リプレイ照合(§17.1 課金整合性)
select assert(
  (select consistent from wallet_audit('00000000-0000-0000-0000-000000000001')),
  '台帳リプレイ=スナップショット一致');

-- 11. 台帳は改変不可
do $$
begin
  begin
    update point_ledger set amount = 999 where idempotency_key = 'k-buy-1';
    raise exception 'ASSERTION FAILED: 台帳をUPDATEできてしまった';
  exception when others then
    if sqlerrm like '%append-only%' then
      raise notice 'ok: 台帳UPDATE拒否';
    else raise;
    end if;
  end;
  begin
    delete from point_ledger where idempotency_key = 'k-buy-1';
    raise exception 'ASSERTION FAILED: 台帳をDELETEできてしまった';
  exception when others then
    if sqlerrm like '%append-only%' then
      raise notice 'ok: 台帳DELETE拒否';
    else raise;
    end if;
  end;
end;
$$;

do $$ begin raise notice '=== ledger_test: ALL PASSED ==='; end $$;

rollback;
