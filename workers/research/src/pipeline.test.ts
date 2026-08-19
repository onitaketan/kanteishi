import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { AgentRunOutput } from '@kanteishi/shared';
import { startInvestigation, runUntilIdle } from './runner';
import type { AgentContext, ExecutorRegistry } from './executor';

/**
 * 調査パイプラインE2E結合テスト。
 * 実DB(マイグレーション適用済みPostgres)に対して、
 *   付与→見積り→RESERVE→DAG並列実行→レポート→COMMIT
 *   必須タスク失敗→REFUND
 * を検証する(§6.2 / §12.2 / §14.2 / FR-05 / FR-09)。
 * DATABASE_URL 未設定時はスキップ。
 */

const url = process.env.DATABASE_URL;

const fakeCatalogExecutor = async (ctx: AgentContext): Promise<AgentRunOutput> => ({
  agent_run_id: `ar_cat_${ctx.taskKey}`,
  claims: [
    {
      claim_type: 'identification_candidate',
      value: { name: '山崎 18年 700ml 旧ラベル候補' },
      evidence_ids: ['ev_catalog_1'],
      counter_evidence_ids: [],
      confidence: 0.9,
      status: 'supported',
      materiality: 'important',
    },
  ],
  missing_information: ['裏ラベルの接写'],
  cost: { model_units: 1, search_calls: 0, ocr_calls: 0 },
});

const fakeVisualExecutor = async (ctx: AgentContext): Promise<AgentRunOutput> => ({
  agent_run_id: `ar_vis_${ctx.taskKey}`,
  claims: [
    {
      claim_type: 'visual_features',
      value: { label_style: '旧ラベル様式' },
      evidence_ids: ['ev_visual_1'],
      counter_evidence_ids: [],
      confidence: 0.7,
      status: 'provisional',
      materiality: 'informational',
    },
  ],
  missing_information: [],
  cost: { model_units: 1, search_calls: 0, ocr_calls: 0 },
});

const fakeOcrExecutor = async (ctx: AgentContext): Promise<AgentRunOutput> => ({
  agent_run_id: `ar_ocr_${ctx.taskKey}`,
  claims: [],
  missing_information: [],
  cost: { model_units: 0, search_calls: 0, ocr_calls: 1 },
});

const happyRegistry: ExecutorRegistry = {
  AG03_visual_analyst: fakeVisualExecutor,
  AG04_mark_ocr_analyst: fakeOcrExecutor,
  AG05_catalog_specialist: fakeCatalogExecutor,
};

describe.skipIf(!url)('調査パイプライン E2E', () => {
  let db: pg.Pool;
  let userId: string;
  let artifactId: string;

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: url, max: 5 });
    const u = await db.query(`insert into auth.users (id) values (gen_random_uuid()) returning id`);
    userId = u.rows[0].id;
    // 0010_auth_provisioning のトリガーが auth.users 挿入時に users/wallets を自動作成するため冪等に
    await db.query(`insert into users (id) values ($1) on conflict (id) do nothing`, [userId]);
    const cat = await db.query(
      `insert into categories (code, name_ja) values ('whisky_test_' || substr(md5(random()::text), 1, 6), 'テスト') returning id`,
    );
    const art = await db.query(
      `insert into artifacts (owner_user_id, category_id) values ($1, $2) returning id`,
      [userId, cat.rows[0].id],
    );
    artifactId = art.rows[0].id;
    // 100P付与
    await db.query(`select wallet_credit($1::uuid, 100, 'purchased', 'test-credit-' || $1::text)`, [userId]);
  });

  afterAll(async () => {
    await db.end();
  });

  it('成功系: L1調査が完走し、レポート生成・20P確定消費・イベント記録', async () => {
    const { investigationId, points } = await startInvestigation(db, {
      artifactId,
      userId,
      targetLevel: 1,
      mode: 'stepwise',
    });
    expect(points).toBe(20);

    // 予約直後: available 80 / reserved 20
    let w = (await db.query('select * from wallets where user_id = $1', [userId])).rows[0];
    expect(w.purchased_balance).toBe(80);
    expect(w.reserved).toBe(20);

    const cycles = await runUntilIdle(db, happyRegistry);
    expect(cycles).toBeGreaterThanOrEqual(6); // visual, ocr, catalog, normalize, calibrate, questions, report

    const inv = (await db.query('select status, current_level from investigations where id = $1', [investigationId])).rows[0];
    expect(inv.status).toBe('completed');
    expect(inv.current_level).toBe(1);

    // レポート: 同定候補あり・価値は根拠不足(金額なし)・真贋未評価
    const rep = (await db.query('select summary_json from reports where investigation_id = $1', [investigationId])).rows[0];
    expect(rep.summary_json.identification.candidate).toContain('山崎');
    expect(rep.summary_json.valuation.status).toBe('insufficient_evidence');
    expect(rep.summary_json.valuation.range).toBeNull();
    expect(rep.summary_json.authenticity.status).toBe('not_evaluated');
    // 追加質問(裏ラベル接写)が次の一手に含まれる
    expect(JSON.stringify(rep.summary_json.next_actions)).toContain('裏ラベル');

    // ポイント: COMMITで確定消費(80のまま、reserved 0)
    w = (await db.query('select * from wallets where user_id = $1', [userId])).rows[0];
    expect(w.purchased_balance).toBe(80);
    expect(w.reserved).toBe(0);
    const audit = (await db.query('select * from wallet_audit($1)', [userId])).rows[0];
    expect(audit.consistent).toBe(true);

    // イベント列(§12.3)
    const events = (
      await db.query('select type from investigation_events where investigation_id = $1 order by id', [investigationId])
    ).rows.map((r) => r.type);
    expect(events[0]).toBe('investigation.started');
    expect(events).toContain('task.started');
    expect(events).toContain('task.completed');
    expect(events[events.length - 1]).toBe('investigation.completed');

    // agent_runs監査が残っている
    const runs = await db.query(
      `select count(*)::int as n from agent_runs ar join research_jobs j on j.id = ar.job_id where j.investigation_id = $1`,
      [investigationId],
    );
    expect(runs.rows[0].n).toBeGreaterThanOrEqual(6);
  });

  it('障害系: 必須タスク(catalog)が全リトライ失敗→REFUNDで全額復帰・failed', async () => {
    const failingRegistry: ExecutorRegistry = {
      ...happyRegistry,
      AG05_catalog_specialist: async () => {
        throw new Error('外部サービス停止(テスト)');
      },
    };

    const { investigationId } = await startInvestigation(db, {
      artifactId,
      userId,
      targetLevel: 1,
      mode: 'stepwise',
    });

    const before = (await db.query('select * from wallets where user_id = $1', [userId])).rows[0];
    expect(before.reserved).toBe(20);

    await runUntilIdle(db, failingRegistry);

    const inv = (await db.query('select status, failure_code from investigations where id = $1', [investigationId])).rows[0];
    expect(inv.status).toBe('failed');
    expect(inv.failure_code).toBe('REQUIRED_TASK_FAILED');

    // REFUND: 全額復帰(80に戻る)、レポートは作られない
    const w = (await db.query('select * from wallets where user_id = $1', [userId])).rows[0];
    expect(w.purchased_balance).toBe(80);
    expect(w.reserved).toBe(0);
    const reports = await db.query('select count(*)::int as n from reports where investigation_id = $1', [investigationId]);
    expect(reports.rows[0].n).toBe(0);

    // 台帳整合(§17.1)
    const audit = (await db.query('select * from wallet_audit($1)', [userId])).rows[0];
    expect(audit.consistent).toBe(true);

    // 失敗イベント
    const events = (
      await db.query('select type, payload from investigation_events where investigation_id = $1 order by id', [investigationId])
    ).rows;
    const last = events[events.length - 1];
    expect(last.type).toBe('investigation.failed');
    expect(last.payload.refundable).toBe(true);

    // catalogはmax_attempts(3)回試行されている
    const attempts = (
      await db.query(`select attempt from research_jobs where investigation_id = $1 and task_key = 'catalog'`, [investigationId])
    ).rows[0];
    expect(attempts.attempt).toBe(3);
  });

  it('残高不足: RESERVE失敗で調査レコードも作られない(原子性)', async () => {
    await expect(
      startInvestigation(db, { artifactId, userId, targetLevel: 3, mode: 'bulk' }), // 120P > 残80
    ).rejects.toThrow(/INSUFFICIENT_BALANCE/);

    const n = (
      await db.query(
        `select count(*)::int as n from investigations where user_id = $1 and target_level = 3`,
        [userId],
      )
    ).rows[0];
    expect(n.n).toBe(0);
  });
});
