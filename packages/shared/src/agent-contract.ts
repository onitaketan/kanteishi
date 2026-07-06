import { z } from 'zod';

/**
 * エージェント出力契約 — 機能設計書 §9.3 準拠。
 * 全エージェントは自然文だけで返さず、この構造化出力を返す。
 * P5 Evidence First: 重要な主張(materiality=important以上)は evidence_ids が空なら
 * バリデーションで弾く(根拠のない数値を表示しない)。
 */

export const claimStatusSchema = z.enum(['provisional', 'supported', 'contested', 'insufficient_evidence', 'retracted']);

export const claimSchema = z
  .object({
    claim_type: z.string().min(1), // 例: edition_candidate, market_range, rarity_condition
    value: z.unknown(),
    evidence_ids: z.array(z.string()).default([]),
    counter_evidence_ids: z.array(z.string()).default([]),
    confidence: z.number().min(0).max(1),
    status: claimStatusSchema,
    /** important な主張は根拠必須。informational は探索メモ扱い。 */
    materiality: z.enum(['important', 'informational']).default('important'),
  })
  .superRefine((claim, ctx) => {
    if (
      claim.materiality === 'important' &&
      claim.status !== 'insufficient_evidence' &&
      claim.evidence_ids.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `important claim "${claim.claim_type}" requires evidence_ids or status=insufficient_evidence (P5 Evidence First)`,
      });
    }
  });

export const agentCostSchema = z.object({
  model_units: z.number().min(0).default(0),
  search_calls: z.number().int().min(0).default(0),
  ocr_calls: z.number().int().min(0).default(0),
});

export const agentRunOutputSchema = z.object({
  agent_run_id: z.string().min(1),
  claims: z.array(claimSchema).default([]),
  missing_information: z.array(z.string()).default([]),
  cost: agentCostSchema,
});

export type Claim = z.infer<typeof claimSchema>;
export type AgentRunOutput = z.infer<typeof agentRunOutputSchema>;

/**
 * report validator (FR-07): レポートに載せる重要主張の根拠紐付け率100%を
 * 出荷前に機械検証する。
 */
export function validateEvidenceLinkage(output: AgentRunOutput): { ok: boolean; violations: string[] } {
  const violations = output.claims
    .filter(
      (c) => c.materiality === 'important' && c.status !== 'insufficient_evidence' && c.evidence_ids.length === 0,
    )
    .map((c) => c.claim_type);
  return { ok: violations.length === 0, violations };
}
