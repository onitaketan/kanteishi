-- artifact ドメイン (§11.2) — 調査対象1点の正本
create table artifacts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references users (id) on delete cascade,
  category_id uuid references categories (id),
  status text not null default 'draft' check (status in ('draft', 'identified', 'investigating', 'archived')),
  visibility artifact_visibility not null default 'private', -- FR-10: 非公開が初期値
  canonical_candidate_id uuid references catalog_items (id),
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index artifacts_owner_status_idx on artifacts (owner_user_id, status);

create table artifact_media (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references artifacts (id) on delete cascade,
  view_type media_view_type not null default 'other',
  storage_key text not null, -- 原本。公開用派生は derived_storage_key
  derived_storage_key text,  -- 匿名化(EXIF除去+ぼかし)済み派生
  sha256 text not null,
  phash text, -- 重複画像・転載検知 (§11.3)
  quality_score numeric(4, 3),
  width int,
  height int,
  created_at timestamptz not null default now()
);
create index artifact_media_artifact_view_idx on artifact_media (artifact_id, view_type);
create index artifact_media_sha256_idx on artifact_media (sha256);
create index artifact_media_phash_idx on artifact_media (phash);

create table media_annotations (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references artifact_media (id) on delete cascade,
  type text not null check (type in ('ocr_text', 'barcode', 'logo', 'mark_region', 'quality_issue')),
  bbox jsonb, -- {x,y,w,h} 正規化座標
  text text,
  confidence numeric(4, 3),
  source text not null default 'client', -- client(端末内) / cloud_ocr / model
  created_at timestamptz not null default now()
);
create index media_annotations_media_type_idx on media_annotations (media_id, type);

-- identify ドメイン — 無料照合の実行記録 (L0)
create table identification_runs (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references artifacts (id) on delete cascade,
  route text not null, -- barcode_exact_match / identifier_exact_match / image_similarity / cache_hit / ocr_candidates / unresolved
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  model_version text, -- AIフォールバック使用時のみ
  detected jsonb not null default '{}', -- texts / barcodes
  search_queries text[] not null default '{}',
  cost_micro bigint not null default 0, -- L0限界原価KPI (§14.3)
  idempotency_key text unique,
  created_at timestamptz not null default now()
);
create index identification_runs_artifact_created_idx on identification_runs (artifact_id, created_at desc);

create table item_candidates (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references identification_runs (id) on delete cascade,
  catalog_item_id uuid references catalog_items (id),
  display_name text not null,
  rank int not null,
  confidence numeric(4, 3) not null,
  feature_matches_json jsonb not null default '[]', -- matched_by: jan / ocr_label / image_similarity ...
  selected_by_user boolean not null default false,
  unique (run_id, rank)
);
