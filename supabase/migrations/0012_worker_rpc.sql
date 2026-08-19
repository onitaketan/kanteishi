-- 調査ジョブキューRPC (§8.1 Queue + DB状態機械 + worker pool / §9.2 並列実行ルール)
-- 依存関係は task_key(調査内で一意なタスク名)で表現する。
-- §9.2: 一つのエージェントが失敗しても他の結果を失わない。
--   必須(required)タスクの恒久失敗 → 残りを即キャンセル(fail-fast、調査はfailedへ)
--   非必須タスクの恒久失敗       → 依存解決済みとして後続を進める(結果はpartial)

alter table research_jobs add column task_key text not null default '';
alter table research_jobs add column required boolean not null default true;
create unique index research_jobs_task_key_idx on research_jobs (investigation_id, task_key);

-- ワーカーが次のジョブを1件取得(並列ワーカー安全: FOR UPDATE SKIP LOCKED)
create or replace function claim_next_job(p_worker text)
returns research_jobs
language plpgsql security definer set search_path = public as $$
declare j research_jobs%rowtype;
begin
  update research_jobs
  set status = 'running', locked_by = p_worker, locked_at = now(),
      attempt = attempt + 1, updated_at = now()
  where id = (
    select id from research_jobs
    where status = 'ready'
    order by priority, created_at
    limit 1
    for update skip locked
  )
  returning * into j;
  return j; -- 取得できない場合は NULL 行
end;
$$;

-- DAG前進: 依存が全て終端状態(succeeded/failed)になったpendingをreadyへ。
-- failedを含む依存は「その出力なしで進む」(§9.2)。cancelledはfail-fast時のみ発生。
create or replace function _advance_dag(v_inv uuid)
returns void
language sql as $$
  update research_jobs d
  set status = 'ready', updated_at = now()
  where d.investigation_id = v_inv
    and d.status = 'pending'
    and not exists (
      select 1
      from jsonb_array_elements_text(d.dependency_json) dep(task_key)
      where not exists (
        select 1 from research_jobs s
        where s.investigation_id = d.investigation_id
          and s.task_key = dep.task_key
          and s.status in ('succeeded', 'failed')
      )
    );
$$;

-- ジョブ完了
create or replace function complete_job(p_job uuid, p_result jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare v_inv uuid;
begin
  update research_jobs
  set status = 'succeeded', result = p_result, completed_units = total_units, updated_at = now()
  where id = p_job and status = 'running'
  returning investigation_id into v_inv;
  if v_inv is null then
    raise exception 'job % is not running', p_job;
  end if;
  perform _advance_dag(v_inv);
end;
$$;

-- ジョブ失敗: リトライ残があれば ready に戻す(バックオフはワーカー側)。
-- 恒久失敗時: 必須ならfail-fast(残りキャンセル)、非必須ならDAGを前進。
create or replace function fail_job(p_job uuid, p_error text)
returns research_jobs
language plpgsql security definer set search_path = public as $$
declare j research_jobs%rowtype;
begin
  select * into j from research_jobs where id = p_job for update;
  if not found then raise exception 'job % not found', p_job; end if;

  if j.attempt < j.max_attempts then
    update research_jobs set status = 'ready', error = p_error, locked_by = null, updated_at = now()
      where id = p_job returning * into j;
    return j;
  end if;

  update research_jobs set status = 'failed', error = p_error, locked_by = null, updated_at = now()
    where id = p_job returning * into j;

  if j.required then
    update research_jobs set status = 'cancelled', updated_at = now()
      where investigation_id = j.investigation_id and status in ('pending', 'ready');
  else
    perform _advance_dag(j.investigation_id);
  end if;
  return j;
end;
$$;

-- 調査の残ジョブ集計(finalize判定用)
create or replace function investigation_job_stats(p_investigation uuid)
returns table (total int, succeeded int, failed int, cancelled int, remaining int)
language sql security definer set search_path = public as $$
  select
    count(*)::int,
    count(*) filter (where status = 'succeeded')::int,
    count(*) filter (where status = 'failed')::int,
    count(*) filter (where status = 'cancelled')::int,
    count(*) filter (where status in ('pending', 'ready', 'running'))::int
  from research_jobs where investigation_id = p_investigation;
$$;

revoke all on function claim_next_job(text) from public, anon, authenticated;
revoke all on function complete_job(uuid, jsonb) from public, anon, authenticated;
revoke all on function fail_job(uuid, text) from public, anon, authenticated;
revoke all on function investigation_job_stats(uuid) from public, anon, authenticated;
revoke all on function _advance_dag(uuid) from public, anon, authenticated;
