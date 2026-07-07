-- W2 Issue#7/#8: Storageバケット3種(§11.1 原画像/匿名化派生/サムネイル)と
-- L0(無料検索)をユーザースコープ(RLS強制)で動かすための追加ポリシー。

-- バケット: すべて非公開。閲覧は署名URL、書き込みは所有者プレフィックスのみ。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('original', 'original', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  ('derived',  'derived',  false, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  ('thumb',    'thumb',    false,  2097152, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- original: 所有者(auth.uid()と一致する先頭フォルダ)のみ読み書き
create policy original_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'original' and (storage.foldername(name))[1] = auth.uid()::text);
create policy original_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'original' and (storage.foldername(name))[1] = auth.uid()::text);

-- derived/thumb はサーバー生成(service_role)のみ書き込み。所有者はread。
create policy derived_owner_select on storage.objects for select to authenticated
  using (bucket_id in ('derived', 'thumb') and (storage.foldername(name))[1] = auth.uid()::text);

-- L0 実行記録: 所有者による insert を許可(識別はユーザースコープAPIで実行)
create policy identification_runs_owner_insert on identification_runs for insert to authenticated
  with check (exists (select 1 from artifacts a where a.id = artifact_id and a.owner_user_id = auth.uid()));

create policy item_candidates_owner_insert on item_candidates for insert to authenticated
  with check (exists (
    select 1 from identification_runs r join artifacts a on a.id = r.artifact_id
    where r.id = run_id and a.owner_user_id = auth.uid()
  ));

-- 候補確定(F-02): selected_by_user の更新を所有者に許可
create policy item_candidates_owner_update on item_candidates for update to authenticated
  using (exists (
    select 1 from identification_runs r join artifacts a on a.id = r.artifact_id
    where r.id = run_id and a.owner_user_id = auth.uid()
  ));

-- 端末内検出(barcode/OCR)の登録を所有者に許可
create policy media_annotations_owner_insert on media_annotations for insert to authenticated
  with check (exists (
    select 1 from artifact_media m join artifacts a on a.id = m.artifact_id
    where m.id = media_id and a.owner_user_id = auth.uid()
  ));
