-- catalog ドメイン (§11.2) — 既知商品DB。P2 Deterministic First の中核
create table categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references categories (id),
  code text not null unique, -- 例: whisky, anime_poster
  name_ja text not null,
  name_en text,
  template_version int not null default 1,
  template jsonb not null default '{}', -- §15.1 カテゴリテンプレート(required_views, rarity_conditions, sources, 免責文言)
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table catalog_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references categories (id),
  canonical_name text not null,
  brand text,
  creator text,
  attributes_json jsonb not null default '{}', -- カテゴリ固有属性(容量、年代、版など)
  embedding vector(1024), -- 画像/テキスト類似検索用
  source text not null default 'manual' check (source in ('manual', 'import', 'confirmed_result')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index catalog_items_category_name_idx on catalog_items (category_id, canonical_name);
create index catalog_items_embedding_idx on catalog_items using hnsw (embedding vector_cosine_ops);

create table catalog_identifiers (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references catalog_items (id) on delete cascade,
  identifier_type text not null check (identifier_type in ('jan', 'ean', 'upc', 'model_number', 'serial_format', 'isbn', 'other')),
  value text not null,
  unique (identifier_type, value)
);
create index catalog_identifiers_item_idx on catalog_identifiers (catalog_item_id);

create table catalog_media (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references catalog_items (id) on delete cascade,
  storage_key text not null,
  view_type media_view_type not null default 'front',
  license text, -- 基準画像の権利情報
  created_at timestamptz not null default now()
);
create index catalog_media_item_view_idx on catalog_media (catalog_item_id, view_type);

-- 多言語 (§16.1): 名称・別名を言語別に分離
create table catalog_item_localizations (
  catalog_item_id uuid not null references catalog_items (id) on delete cascade,
  locale text not null,
  name text not null,
  aliases text[] not null default '{}',
  primary key (catalog_item_id, locale)
);
