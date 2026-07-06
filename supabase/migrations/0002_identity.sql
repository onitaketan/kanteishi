-- identity ドメイン (§11.2)
-- auth.users(Supabase Auth)を正本とし、アプリ側属性を users に持つ
create table users (
  id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  locale text not null default 'ja',
  country_code text not null default 'JP',
  is_guest boolean not null default false,
  created_at timestamptz not null default now()
);
create index users_locale_status_idx on users (locale, status);

create table user_profiles (
  user_id uuid primary key references users (id) on delete cascade,
  display_name text,
  avatar_media_id uuid,
  trust_score numeric(5, 2) not null default 0,
  updated_at timestamptz not null default now()
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  platform text not null check (platform in ('web', 'ios', 'android')),
  app_version text,
  push_token text,
  attestation jsonb,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index devices_user_platform_idx on devices (user_id, platform);

create table user_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  consent_type text not null, -- terms / privacy / image_use / publish
  version text not null,
  agreed_at timestamptz not null default now(),
  unique (user_id, consent_type, version)
);
create index user_consents_type_version_idx on user_consents (consent_type, version);
