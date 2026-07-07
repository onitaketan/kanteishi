-- W2 Issue#6: auth.users → アプリ側テーブルの自動プロビジョニング
-- 新規認証ユーザー(匿名=ゲスト含む)作成時に users / user_profiles / wallets を用意する。
-- ゲスト(is_anonymous)がメール登録で本登録に昇格したら is_guest を解除(同一IDのためデータは自動引継ぎ)。

create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, is_guest)
  values (new.id, coalesce(new.is_anonymous, false))
  on conflict (id) do nothing;

  insert into public.user_profiles (user_id) values (new.id)
  on conflict (user_id) do nothing;

  insert into public.wallets (user_id) values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.handle_auth_user_upgraded() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) = false then
    update public.users set is_guest = false where id = new.id and is_guest;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_upgraded
  after update on auth.users
  for each row
  when (old.is_anonymous is distinct from new.is_anonymous)
  execute function public.handle_auth_user_upgraded();
