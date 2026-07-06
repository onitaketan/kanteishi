-- RLS (§17.2): artifact / report は owner/supporter/admin の明示ACL。
-- 書き込みの多く(台帳・調査状態遷移)は service_role の RPC / API 経由のみ。
-- service_role は RLS をバイパスするため、ここでは end-user(authenticated/anon)の
-- 読み書き範囲だけを定義する。

alter table users enable row level security;
create policy users_self_select on users for select using (id = auth.uid());
create policy users_self_update on users for update using (id = auth.uid());

alter table user_profiles enable row level security;
create policy user_profiles_self on user_profiles for all using (user_id = auth.uid());

alter table devices enable row level security;
create policy devices_self on devices for all using (user_id = auth.uid());

alter table user_consents enable row level security;
create policy user_consents_self_select on user_consents for select using (user_id = auth.uid());
create policy user_consents_self_insert on user_consents for insert with check (user_id = auth.uid());

-- catalog / categories / source_registry: 読み取り公開(マスタ)。書き込みは管理API(service_role)のみ
alter table categories enable row level security;
create policy categories_read on categories for select using (is_active);
alter table catalog_items enable row level security;
create policy catalog_items_read on catalog_items for select using (true);
alter table catalog_identifiers enable row level security;
create policy catalog_identifiers_read on catalog_identifiers for select using (true);
alter table catalog_media enable row level security;
create policy catalog_media_read on catalog_media for select using (true);
alter table catalog_item_localizations enable row level security;
create policy catalog_item_localizations_read on catalog_item_localizations for select using (true);
alter table point_products enable row level security;
create policy point_products_read on point_products for select using (is_active);

-- artifact: 所有者のみ
alter table artifacts enable row level security;
create policy artifacts_owner on artifacts for all using (owner_user_id = auth.uid());

alter table artifact_media enable row level security;
create policy artifact_media_owner on artifact_media for all
  using (exists (select 1 from artifacts a where a.id = artifact_id and a.owner_user_id = auth.uid()));

alter table media_annotations enable row level security;
create policy media_annotations_owner on media_annotations for select
  using (exists (
    select 1 from artifact_media m join artifacts a on a.id = m.artifact_id
    where m.id = media_id and a.owner_user_id = auth.uid()
  ));

alter table identification_runs enable row level security;
create policy identification_runs_owner on identification_runs for select
  using (exists (select 1 from artifacts a where a.id = artifact_id and a.owner_user_id = auth.uid()));

alter table item_candidates enable row level security;
create policy item_candidates_owner on item_candidates for select
  using (exists (
    select 1 from identification_runs r join artifacts a on a.id = r.artifact_id
    where r.id = run_id and a.owner_user_id = auth.uid()
  ));

-- research: 所有者read。状態遷移はAPI(service_role)のみ
alter table investigations enable row level security;
create policy investigations_owner_select on investigations for select using (user_id = auth.uid());
alter table research_plans enable row level security;
create policy research_plans_owner on research_plans for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table research_jobs enable row level security;
create policy research_jobs_owner on research_jobs for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table agent_runs enable row level security; -- end-userには非公開(監査用)
alter table investigation_questions enable row level security;
create policy investigation_questions_owner on investigation_questions for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table question_answers enable row level security;
create policy question_answers_owner_select on question_answers for select using (user_id = auth.uid());
create policy question_answers_owner_insert on question_answers for insert with check (user_id = auth.uid());
alter table investigation_events enable row level security;
create policy investigation_events_owner on investigation_events for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));

-- evidence / value / report: 調査所有者がread
alter table source_registry enable row level security;
create policy source_registry_read on source_registry for select using (is_active);
alter table evidence_items enable row level security;
create policy evidence_items_read on evidence_items for select using (true); -- URL/事実のみ。取得はservice_role
alter table claims enable row level security;
create policy claims_owner on claims for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table claim_evidence enable row level security;
create policy claim_evidence_owner on claim_evidence for select
  using (exists (
    select 1 from claims c join investigations i on i.id = c.investigation_id
    where c.id = claim_id and i.user_id = auth.uid()
  ));
alter table comparables enable row level security;
create policy comparables_owner on comparables for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table valuation_estimates enable row level security;
create policy valuation_estimates_owner on valuation_estimates for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table authenticity_assessments enable row level security;
create policy authenticity_assessments_owner on authenticity_assessments for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table rarity_conditions enable row level security;
create policy rarity_conditions_owner on rarity_conditions for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));
alter table reports enable row level security;
create policy reports_owner on reports for select
  using (exists (select 1 from investigations i where i.id = investigation_id and i.user_id = auth.uid()));

-- billing: 本人read-only。全変更はRPC(service_role)
alter table wallets enable row level security;
create policy wallets_self_select on wallets for select using (user_id = auth.uid());
alter table point_ledger enable row level security;
create policy point_ledger_self_select on point_ledger for select using (wallet_id = auth.uid());
alter table point_reservations enable row level security;
create policy point_reservations_self_select on point_reservations for select using (wallet_id = auth.uid());
alter table web_purchases enable row level security;
create policy web_purchases_self_select on web_purchases for select using (user_id = auth.uid());

-- social: 公開postは全員read、自分のpostはCRUD
alter table posts enable row level security;
create policy posts_public_read on posts for select
  using (moderation_status = 'approved' and visibility = 'public' or user_id = auth.uid());
create policy posts_owner_insert on posts for insert with check (user_id = auth.uid());
create policy posts_owner_update on posts for update using (user_id = auth.uid());
alter table reactions enable row level security;
create policy reactions_self on reactions for all using (user_id = auth.uid());
alter table moderation_reports enable row level security;
create policy moderation_reports_reporter on moderation_reports for insert with check (reporter_id = auth.uid());
alter table user_blocks enable row level security;
create policy user_blocks_self on user_blocks for all using (blocker_id = auth.uid());

-- ops
alter table notifications enable row level security;
create policy notifications_self on notifications for select using (user_id = auth.uid());
alter table cost_events enable row level security;   -- 管理専用
alter table audit_logs enable row level security;    -- 管理専用
alter table feature_flags enable row level security;
create policy feature_flags_read on feature_flags for select using (true);
