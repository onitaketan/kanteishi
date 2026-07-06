-- social ドメイン (MVP-lite) + safety + ops (§11.2)
create table posts (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references artifacts (id) on delete cascade,
  user_id uuid not null references users (id),
  title text,
  body text,
  visibility text not null default 'public' check (visibility in ('public', 'draft')),
  moderation_status moderation_status not null default 'pending',
  is_featured boolean not null default false, -- 運営選定フィード
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create index posts_status_published_idx on posts (moderation_status, published_at desc);

create table reactions (
  post_id uuid not null references posts (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  type text not null check (type in ('save', 'like')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, type)
);

create table moderation_reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references posts (id) on delete set null,
  reporter_id uuid not null references users (id),
  reason text not null,
  detail text,
  status text not null default 'open' check (status in ('open', 'reviewing', 'actioned', 'dismissed')),
  created_at timestamptz not null default now()
);
create index moderation_reports_status_idx on moderation_reports (status, created_at);

create table user_blocks (
  blocker_id uuid not null references users (id) on delete cascade,
  blocked_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

-- ops ドメイン
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  type text not null,
  payload_json jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_read_idx on notifications (user_id, read_at nulls first, created_at desc);

-- 原価イベント (§14.3): agent_run毎の原価をmicro円単位で記録
create table cost_events (
  id bigint generated always as identity primary key,
  investigation_id uuid references investigations (id) on delete set null,
  identification_run_id uuid references identification_runs (id) on delete set null,
  agent_run_id uuid references agent_runs (id) on delete set null,
  provider text not null, -- anthropic / google_vision / search_api / storage ...
  units jsonb not null default '{}', -- input_tokens / output_tokens / calls ...
  amount_micro bigint not null default 0, -- 円 x 1e6
  created_at timestamptz not null default now()
);
create index cost_events_investigation_idx on cost_events (investigation_id);
create index cost_events_provider_created_idx on cost_events (provider, created_at);

create table audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  target_type text not null,
  target_id text not null,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_target_idx on audit_logs (target_type, target_id, created_at desc);

create table feature_flags (
  key text not null,
  scope text not null default 'global', -- global / country:JP / category:whisky / user:<id>
  value_json jsonb not null default '{}',
  starts_at timestamptz,
  ends_at timestamptz,
  primary key (key, scope)
);
