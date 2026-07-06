-- evidence ドメイン (§11.2) — Claim-Evidence Graph (§10.5)
-- スクレイピングを前提にせず、ソースは source_registry で許諾・品質管理 (§17.2)
create table source_registry (
  id uuid primary key default gen_random_uuid(),
  domain text not null unique,
  source_type text not null, -- official / auction_sold / marketplace / literature / community
  quality_tier source_tier not null,
  access_method text not null default 'web_search' check (access_method in ('api', 'licensed_db', 'web_search', 'manual')),
  display_policy jsonb not null default '{}', -- 表示権・引用範囲
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

create table evidence_items (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references source_registry (id),
  canonical_url text,
  canonical_url_hash text not null,
  title text,
  observed_at timestamptz not null default now(),
  facts_json jsonb not null default '{}',
  content_hash text not null,
  quality_tier source_tier not null default 'C',
  -- §11.3: 版管理 — 古い情報を上書きしない
  unique (canonical_url_hash, observed_at, content_hash)
);
create index evidence_items_url_date_idx on evidence_items (canonical_url_hash, observed_at desc);

create table claims (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  claim_type text not null,
  value_json jsonb,
  confidence numeric(4, 3) not null,
  status text not null default 'provisional'
    check (status in ('provisional', 'supported', 'contested', 'insufficient_evidence', 'retracted')),
  materiality text not null default 'important' check (materiality in ('important', 'informational')),
  created_at timestamptz not null default now()
);
create index claims_investigation_type_idx on claims (investigation_id, claim_type);

create table claim_evidence (
  claim_id uuid not null references claims (id) on delete cascade,
  evidence_id uuid not null references evidence_items (id),
  relation text not null check (relation in ('supports', 'contradicts', 'context')),
  weight numeric(4, 3) not null default 0.5,
  rationale text,
  primary key (claim_id, evidence_id)
);

-- value ドメイン
create table comparables (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  evidence_id uuid not null references evidence_items (id),
  match_tier text not null check (match_tier in ('same_item', 'near_edition', 'similar_class')), -- §10.3 層別
  listing_type text not null check (listing_type in ('sold', 'listed')), -- 落札/成約と出品中を分離
  price numeric(14, 2) not null,
  currency text not null,
  traded_at date,
  condition_json jsonb not null default '{}',
  excluded boolean not null default false,
  exclusion_reason text, -- R-07: 除外理由の提示
  created_at timestamptz not null default now()
);
create index comparables_investigation_tier_idx on comparables (investigation_id, match_tier);

create table valuation_estimates (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  version int not null,
  status text not null check (status in ('estimated', 'insufficient_evidence', 'withheld')),
  low numeric(14, 2),
  median numeric(14, 2),
  high numeric(14, 2),
  currency text,
  sample_size int not null default 0,
  methodology jsonb not null default '{}', -- 正規化・外れ値除外の記録 (§10.3)
  confidence numeric(4, 3),
  as_of date,
  created_at timestamptz not null default now(),
  unique (investigation_id, version),
  -- §10.3-5: 根拠不足なら金額を出さない
  check (status = 'estimated' or (low is null and median is null and high is null))
);

create table authenticity_assessments (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  version int not null,
  status authenticity_status not null default 'not_evaluated',
  support_score numeric(4, 3),
  risk_level text check (risk_level in ('low', 'medium', 'high', 'unknown')),
  details_json jsonb not null default '{}', -- supporting_features / contradictions / missing_checks
  created_at timestamptz not null default now(),
  unique (investigation_id, version)
);

create table rarity_conditions (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  condition_code text not null, -- カテゴリテンプレートの rarity_conditions.code
  state text not null default 'unknown' check (state in ('confirmed', 'denied', 'unknown', 'needs_capture')),
  impact text, -- 価値への影響説明
  evidence_ids uuid[] not null default '{}',
  unique (investigation_id, condition_code)
);

-- report ドメイン
create table reports (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  version int not null,
  locale text not null default 'ja',
  summary_json jsonb not null, -- 付録C 構造(reportSchema準拠)
  created_at timestamptz not null default now(),
  unique (investigation_id, version, locale)
);
