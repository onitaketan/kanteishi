-- research ドメイン (§11.2) — 詳細調査・DAG・エージェント実行監査
create table investigations (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references artifacts (id) on delete cascade,
  user_id uuid not null references users (id),
  target_level int not null check (target_level between 1 and 5),
  current_level int not null default 0,
  mode research_mode not null,
  status investigation_status not null default 'quoted',
  quoted_points int not null check (quoted_points > 0),
  quote_expires_at timestamptz, -- §5.3: 残高不足→購入→戻っても見積り保持
  planned_work jsonb not null default '[]', -- 付録B planned_work
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index investigations_user_status_idx on investigations (user_id, status);
create index investigations_artifact_idx on investigations (artifact_id);

create table research_plans (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  version int not null default 1,
  tasks_json jsonb not null, -- DAG定義(タスク・依存・レーン)
  budget_json jsonb not null, -- レベル別ハードキャップ (§9.2)
  created_at timestamptz not null default now(),
  unique (investigation_id, version)
);

-- キュー兼状態機械 (§8.1 Queue + DB状態機械 + worker pool)
create table research_jobs (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  task_type text not null, -- AGxx_...
  lane text not null,      -- image / item_edition / condition / market / authenticity / evidence
  label text not null,     -- 進行画面表示用(「国内外の比較事例」等)
  dependency_json jsonb not null default '[]', -- 先行job idの配列
  status job_status not null default 'pending',
  priority int not null default 100,
  total_units int not null default 1,
  completed_units int not null default 0,
  attempt int not null default 0,
  max_attempts int not null default 3,
  locked_by text,
  locked_at timestamptz,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index research_jobs_ready_idx on research_jobs (status, priority, created_at);
create index research_jobs_investigation_idx on research_jobs (investigation_id);

-- モデル・検索実行の監査+キャッシュ (§12.4: input_hash + agent_type + model_version)
create table agent_runs (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references research_jobs (id) on delete set null,
  agent_type text not null,
  input_hash text not null,
  model_version text not null default 'none',
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  output jsonb, -- agentRunOutputSchema 準拠
  cost jsonb not null default '{}', -- model_units / search_calls / ocr_calls
  latency_ms int,
  created_at timestamptz not null default now()
);
create unique index agent_runs_cache_idx on agent_runs (input_hash, agent_type, model_version)
  where status = 'succeeded';

create table investigation_questions (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references investigations (id) on delete cascade,
  type text not null check (type in ('capture', 'measure', 'text', 'choice', 'provenance')),
  prompt text not null,
  reason text not null, -- なぜ聞くか(P7: 改善見込み÷利用者負担)
  expected_gain numeric(4, 3),
  priority int not null default 100,
  required_view media_view_type,
  status text not null default 'open' check (status in ('open', 'answered', 'skipped', 'expired')),
  created_at timestamptz not null default now()
);
create index investigation_questions_inv_status_idx on investigation_questions (investigation_id, status);

create table question_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references investigation_questions (id) on delete cascade,
  user_id uuid not null references users (id),
  value_json jsonb,
  media_id uuid references artifact_media (id),
  answered_at timestamptz not null default now()
);

-- 進行イベント (§12.3) — SSE/Realtime配信の正本
create table investigation_events (
  id bigint generated always as identity primary key,
  investigation_id uuid not null references investigations (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index investigation_events_inv_id_idx on investigation_events (investigation_id, id);
