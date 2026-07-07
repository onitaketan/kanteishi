import { agentRunOutputSchema, type AgentRunOutput, type AgentType } from '@kanteishi/shared';

/**
 * エージェント実行インターフェース。
 * 実装は (1) Claude API 実行系(W5〜)、(2) ルールベース、(3) テスト用フェイク。
 * 出力は必ず agentRunOutputSchema で検証してから返す(§9.3 出力契約)。
 */

export interface AgentContext {
  investigationId: string;
  artifactId: string;
  taskKey: string;
  targetLevel: number;
  categoryCode: string | null;
  /** 先行タスクの出力(taskKey → output)。依存結果を入力にする */
  upstream: Record<string, AgentRunOutput>;
}

export type AgentExecutor = (ctx: AgentContext) => Promise<AgentRunOutput>;

export type ExecutorRegistry = Partial<Record<AgentType, AgentExecutor>>;

export function validateOutput(raw: unknown): AgentRunOutput {
  return agentRunOutputSchema.parse(raw);
}

/** ルールベースのデフォルト実装(外部AI不要のエージェント) */
export const ruleBasedExecutors: ExecutorRegistry = {
  // AG-10 Evidence Normalizer v0: 上流claimsの重複除去(claim_type+value単位)。
  // 上流の missing_information を集約して下流(calibrate→questions)へ伝搬する。
  AG10_evidence_normalizer: async (ctx) => {
    const seen = new Set<string>();
    let kept = 0;
    let dropped = 0;
    for (const out of Object.values(ctx.upstream)) {
      for (const claim of out.claims) {
        const key = `${claim.claim_type}:${JSON.stringify(claim.value)}`;
        if (seen.has(key)) dropped += 1;
        else {
          seen.add(key);
          kept += 1;
        }
      }
    }
    const missing = [...new Set(Object.values(ctx.upstream).flatMap((o) => o.missing_information))];
    return validateOutput({
      agent_run_id: `ar_norm_${ctx.investigationId.slice(0, 8)}`,
      claims: [
        {
          claim_type: 'evidence_summary',
          value: { kept, dropped },
          evidence_ids: [],
          counter_evidence_ids: [],
          confidence: 1,
          status: 'supported',
          materiality: 'informational',
        },
      ],
      missing_information: missing,
      cost: { model_units: 0, search_calls: 0, ocr_calls: 0 },
    });
  },

  // AG-12 Confidence Calibrator v0: 上流の平均confidenceと情報充足度(粗い初期値)
  AG12_confidence_calibrator: async (ctx) => {
    const confidences: number[] = [];
    for (const out of Object.values(ctx.upstream)) {
      for (const claim of out.claims) {
        if (claim.materiality === 'important') confidences.push(claim.confidence);
      }
    }
    const missing = Object.values(ctx.upstream).flatMap((o) => o.missing_information);
    const completeness = Math.max(0, Math.min(1, 1 - missing.length * 0.15));
    const avg = confidences.length > 0 ? confidences.reduce((a, b) => a + b, 0) / confidences.length : 0;
    return validateOutput({
      agent_run_id: `ar_cal_${ctx.investigationId.slice(0, 8)}`,
      claims: [
        {
          claim_type: 'information_completeness',
          value: { score: Number(completeness.toFixed(2)) },
          evidence_ids: [],
          counter_evidence_ids: [],
          confidence: 1,
          status: 'supported',
          materiality: 'informational',
        },
        {
          claim_type: 'identification_confidence',
          value: { score: Number(avg.toFixed(2)) },
          evidence_ids: [],
          counter_evidence_ids: [],
          confidence: 1,
          status: 'supported',
          materiality: 'informational',
        },
      ],
      missing_information: missing,
      cost: { model_units: 0, search_calls: 0, ocr_calls: 0 },
    });
  },

  // AG-13 Question Planner v0: 上流のmissing_informationを質問候補化
  AG13_question_planner: async (ctx) => {
    const missing = [...new Set(Object.values(ctx.upstream).flatMap((o) => o.missing_information))];
    return validateOutput({
      agent_run_id: `ar_q_${ctx.investigationId.slice(0, 8)}`,
      claims: missing.slice(0, 5).map((m, i) => ({
        claim_type: 'next_capture',
        value: { instruction: m, priority: i + 1 },
        evidence_ids: [],
        counter_evidence_ids: [],
        confidence: 0.8,
        status: 'supported' as const,
        materiality: 'informational' as const,
      })),
      missing_information: [],
      cost: { model_units: 0, search_calls: 0, ocr_calls: 0 },
    });
  },
};
