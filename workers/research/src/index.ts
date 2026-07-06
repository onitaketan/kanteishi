/**
 * 調査DAGワーカー(骨格) — W5-6で実装。
 *
 * 実行モデル(設計書§8.1 / §9.2):
 * 1. research_jobs から status='ready' を priority順に SELECT ... FOR UPDATE SKIP LOCKED で取得
 * 2. task_type(AGxx)に応じてエージェント実行。出力は agentRunOutputSchema で検証
 * 3. agent_runs へ監査記録(input_hash + agent_type + model_version でキャッシュ)
 * 4. investigation_events へ進行イベント(task.started / task.progress / task.completed)
 * 5. 依存が全て succeeded になった後続jobを ready へ
 * 6. 必須タスク欠落→partial、全滅→failed+wallet_refund。正常完了→report生成+wallet_commit
 *
 * レベル別ハードキャップ(DEFAULT_LEVEL_BUDGETS)を超える実行は開始しない(見積り外消費の禁止)。
 */
import { DEFAULT_LEVEL_BUDGETS } from '@kanteishi/shared';

export function plannedBudgetFor(level: 1 | 2 | 3 | 4 | 5) {
  return DEFAULT_LEVEL_BUDGETS[level];
}
