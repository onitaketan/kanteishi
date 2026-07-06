-- 鑑定士 スキーマv1 / 機能設計書 Ver.1.0 §11 準拠
create extension if not exists pgcrypto;
create extension if not exists vector;

-- 調査状態機械 (§12.2)
create type investigation_status as enum (
  'quoted', 'reserved', 'queued', 'running', 'needs_input',
  'partial', 'completed', 'failed', 'cancelled'
);

create type research_mode as enum ('ai_recommended', 'stepwise', 'bulk');

create type job_status as enum ('pending', 'ready', 'running', 'succeeded', 'failed', 'skipped', 'cancelled');

-- 台帳イベント (§14.2)
create type ledger_event_type as enum ('PURCHASE', 'PROMO', 'RESERVE', 'RELEASE', 'COMMIT', 'REFUND', 'ADJUST');

create type point_bucket as enum ('purchased', 'promo');

-- ソース品質 Tier (§10.2)
create type source_tier as enum ('S', 'A', 'B', 'C', 'D');

-- 真贋リスク表示区分 (§10.4)
create type authenticity_status as enum ('consistent', 'contradiction', 'unconfirmed', 'undeterminable', 'not_evaluated');

create type artifact_visibility as enum ('private', 'public_anonymized');

create type media_view_type as enum ('front', 'back', 'bottom', 'top', 'side', 'mark', 'label', 'box', 'detail', 'other');

create type moderation_status as enum ('pending', 'approved', 'hidden', 'removed');
