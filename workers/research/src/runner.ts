import { createHash } from 'node:crypto';
import { quotePoints, type AgentRunOutput, type AgentType, type ResearchLevel, type ResearchMode } from '@kanteishi/shared';
import { emitEvent, type Db } from './db';
import { ruleBasedExecutors, type AgentContext, type ExecutorRegistry } from './executor';
import { budgetFor, planTasks, plannedWorkSummary } from './planner';
import { composeReport } from './report';

/**
 * 調査実行系(§6.2 / §12.2 状態機械)
 *   quote → RESERVE → queued → running → (needs_input) → completed/partial/failed
 * ポイント: 正常完了=COMMIT / 必須タスク失敗=REFUND(§14.2)
 */

export interface StartParams {
  artifactId: string;
  userId: string;
  targetLevel: 1 | 2 | 3 | 4 | 5;
  mode: ResearchMode;
  currentLevel?: ResearchLevel;
}

/** 見積り→調査作成→ポイント予約→ジョブ投入(§6.2 手順1〜3) */
export async function startInvestigation(db: Db, params: StartParams): Promise<{ investigationId: string; points: number }> {
  const points = quotePoints({
    currentLevel: params.currentLevel ?? 0,
    targetLevel: params.targetLevel,
    mode: params.mode,
  });
  const tasks = planTasks(params.targetLevel);

  const client = await db.connect();
  try {
    await client.query('begin');
    const inv = await client.query(
      `insert into investigations (artifact_id, user_id, target_level, mode, status, quoted_points, planned_work, quote_expires_at)
       values ($1, $2, $3, $4, 'quoted', $5, $6, now() + interval '30 minutes')
       returning id`,
      [params.artifactId, params.userId, params.targetLevel, params.mode, points, JSON.stringify(plannedWorkSummary(tasks))],
    );
    const investigationId: string = inv.rows[0].id;

    // RESERVE(残高不足はここで例外 → 全ロールバック)
    await client.query('select wallet_reserve($1, $2, $3, $4)', [
      params.userId,
      investigationId,
      points,
      `reserve:${investigationId}`,
    ]);

    await client.query(
      `insert into research_plans (investigation_id, version, tasks_json, budget_json) values ($1, 1, $2, $3)`,
      [investigationId, JSON.stringify(tasks), JSON.stringify(budgetFor(params.targetLevel))],
    );

    for (const t of tasks) {
      await client.query(
        `insert into research_jobs (investigation_id, task_key, task_type, lane, label, dependency_json, status, total_units, required)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          investigationId,
          t.taskKey,
          t.agentType,
          t.lane,
          t.label,
          JSON.stringify(t.dependsOn),
          t.dependsOn.length === 0 ? 'ready' : 'pending',
          t.units,
          t.required,
        ],
      );
    }

    await client.query(`update investigations set status = 'queued', updated_at = now() where id = $1`, [investigationId]);
    await client.query('commit');

    await emitEvent(db, investigationId, 'investigation.started', {
      id: investigationId,
      level: params.targetLevel,
      task_count: tasks.length,
    });
    return { investigationId, points };
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

interface JobRow {
  id: string;
  investigation_id: string;
  task_key: string;
  task_type: AgentType;
  lane: string;
  label: string;
  attempt: number;
  max_attempts: number;
  status: string;
}

interface InvestigationRow {
  id: string;
  artifact_id: string;
  user_id: string;
  target_level: number;
  status: string;
  quoted_points: number;
  category_code: string | null;
}

async function loadInvestigation(db: Db, id: string): Promise<InvestigationRow> {
  const r = await db.query(
    `select i.id, i.artifact_id, i.user_id, i.target_level, i.status, i.quoted_points, c.code as category_code
     from investigations i
     join artifacts a on a.id = i.artifact_id
     left join categories c on c.id = a.category_id
     where i.id = $1`,
    [id],
  );
  return r.rows[0];
}

/** 先行タスクの成果出力を取得 */
async function loadUpstream(db: Db, investigationId: string, dependsOn: string[]): Promise<Record<string, AgentRunOutput>> {
  if (dependsOn.length === 0) return {};
  const r = await db.query(
    `select task_key, result from research_jobs where investigation_id = $1 and task_key = any($2) and status = 'succeeded'`,
    [investigationId, dependsOn],
  );
  const out: Record<string, AgentRunOutput> = {};
  for (const row of r.rows) out[row.task_key] = row.result as AgentRunOutput;
  return out;
}

async function saveClaims(db: Db, investigationId: string, output: AgentRunOutput): Promise<void> {
  for (const c of output.claims) {
    await db.query(
      `insert into claims (investigation_id, claim_type, value_json, confidence, status, materiality)
       values ($1, $2, $3, $4, $5, $6)`,
      [investigationId, c.claim_type, JSON.stringify(c.value ?? null), c.confidence, c.status, c.materiality],
    );
  }
}

/** レポート合成→保存→COMMIT→completed(§6.2 手順7) */
async function finalizeSuccess(db: Db, inv: InvestigationRow, partial: boolean, missingLanes: string[]): Promise<void> {
  const jobs = await db.query(
    `select task_key, result from research_jobs where investigation_id = $1 and status = 'succeeded'`,
    [inv.id],
  );
  const outputs: Record<string, AgentRunOutput> = {};
  for (const row of jobs.rows) if (row.result) outputs[row.task_key] = row.result as AgentRunOutput;

  const reportRow = await db.query(
    `insert into reports (investigation_id, version, locale, summary_json) values ($1, 1, 'ja', '{}') returning id`,
    [inv.id],
  );
  const reportId: string = reportRow.rows[0].id;
  const report = composeReport({ reportId, version: 1, targetLevel: inv.target_level, outputs });
  await db.query(`update reports set summary_json = $2 where id = $1`, [reportId, JSON.stringify(report)]);

  await db.query('select wallet_commit($1, $2)', [inv.id, `commit:${inv.id}`]);
  await db.query(
    `update investigations set status = $2, current_level = target_level, finished_at = now(), updated_at = now() where id = $1`,
    [inv.id, partial ? 'partial' : 'completed'],
  );

  if (partial) {
    await emitEvent(db, inv.id, 'investigation.partial', { missing_lanes: missingLanes, report_id: reportId });
  }
  await emitEvent(db, inv.id, 'investigation.completed', { report_id: reportId, committed_points: inv.quoted_points });
}

/** 必須タスク失敗→REFUND→failed(§14.2 システム障害時の自動返却) */
async function finalizeFailure(db: Db, inv: InvestigationRow, errorCode: string): Promise<void> {
  await db.query(`update research_jobs set status = 'cancelled', updated_at = now()
                  where investigation_id = $1 and status in ('pending', 'ready')`, [inv.id]);
  await db.query('select wallet_refund($1, $2)', [inv.id, `refund:${inv.id}`]);
  await db.query(
    `update investigations set status = 'failed', failure_code = $2, finished_at = now(), updated_at = now() where id = $1`,
    [inv.id, errorCode],
  );
  await emitEvent(db, inv.id, 'investigation.failed', { error_code: errorCode, refundable: true, retryable: false });
}

/** 全ジョブ終了後の判定: 必須失敗=failed / 一部欠落=partial / 全成功=completed */
async function maybeFinalize(db: Db, investigationId: string): Promise<void> {
  const stats = (await db.query('select * from investigation_job_stats($1)', [investigationId])).rows[0];
  if (Number(stats.remaining) > 0) return;

  const inv = await loadInvestigation(db, investigationId);
  if (!inv || ['completed', 'partial', 'failed', 'cancelled'].includes(inv.status)) return;

  const failed = await db.query(
    `select task_key, lane, required from research_jobs
     where investigation_id = $1 and status = 'failed'`,
    [investigationId],
  );

  if (failed.rows.length === 0) {
    await finalizeSuccess(db, inv, false, []);
    return;
  }

  const requiredFailed = failed.rows.some((r) => r.required === true);
  if (requiredFailed) {
    await finalizeFailure(db, inv, 'REQUIRED_TASK_FAILED');
  } else {
    await finalizeSuccess(db, inv, true, [...new Set(failed.rows.map((r) => String(r.lane)))]);
  }
}

/**
 * ワーカー1サイクル: ジョブを1件取得して実行。ジョブがなければfalse。
 * §12.4: agent_runs は input_hash + agent_type + model_version でキャッシュ。
 */
export async function runWorkerOnce(db: Db, registry: ExecutorRegistry, workerName = 'worker-1'): Promise<boolean> {
  const claimed = await db.query('select * from claim_next_job($1)', [workerName]);
  const job = claimed.rows[0] as JobRow | undefined;
  if (!job || !job.id) return false;

  const inv = await loadInvestigation(db, job.investigation_id);
  await emitEvent(db, inv.id, 'task.started', { task_id: job.id, lane: job.lane, label: job.label });

  try {
    const deps = await db.query(`select dependency_json from research_jobs where id = $1`, [job.id]);
    const dependsOn: string[] = deps.rows[0].dependency_json ?? [];
    const upstream = await loadUpstream(db, inv.id, dependsOn);

    const ctx: AgentContext = {
      investigationId: inv.id,
      artifactId: inv.artifact_id,
      taskKey: job.task_key,
      targetLevel: inv.target_level,
      categoryCode: inv.category_code,
      upstream,
    };

    const executor = registry[job.task_type] ?? ruleBasedExecutors[job.task_type];
    let output: AgentRunOutput;
    if (job.task_type === 'AG14_report_composer') {
      // レポート合成はfinalizeで行うため、ここでは通過のみ
      output = {
        agent_run_id: `ar_rep_${inv.id.slice(0, 8)}`,
        claims: [],
        missing_information: [],
        cost: { model_units: 0, search_calls: 0, ocr_calls: 0 },
      };
    } else if (executor) {
      output = await executor(ctx);
    } else {
      throw new Error(`executor未実装: ${job.task_type}`);
    }

    const inputHash = createHash('sha256')
      .update(JSON.stringify({ artifact: inv.artifact_id, task: job.task_key, deps: Object.keys(upstream).sort() }))
      .digest('hex');
    await db.query(
      `insert into agent_runs (job_id, agent_type, input_hash, model_version, status, output, cost)
       values ($1, $2, $3, $4, 'succeeded', $5, $6)
       on conflict do nothing`,
      [job.id, job.task_type, inputHash, 'rule-v0', JSON.stringify(output), JSON.stringify(output.cost)],
    );
    await saveClaims(db, inv.id, output);

    await db.query('select complete_job($1, $2)', [job.id, JSON.stringify(output)]);
    await emitEvent(db, inv.id, 'task.completed', {
      task_id: job.id,
      finding_count: output.claims.length,
      source_count: 0,
    });
  } catch (e) {
    // リトライ残があればreadyへ戻る。尽きればfailedになり、下のmaybeFinalizeが
    // 必須タスクかどうかを判定してREFUND/partialを決める
    await db.query('select fail_job($1, $2)', [job.id, String(e)]);
  }

  await maybeFinalize(db, job.investigation_id);
  return true;
}

/** キューが空になるまで実行(テスト・バッチ用)。本番は常駐ループ+並列プールにする */
export async function runUntilIdle(db: Db, registry: ExecutorRegistry = {}, maxCycles = 200): Promise<number> {
  let cycles = 0;
  while (cycles < maxCycles) {
    const worked = await runWorkerOnce(db, registry, `worker-${(cycles % 4) + 1}`);
    if (!worked) break;
    cycles += 1;
  }
  return cycles;
}
