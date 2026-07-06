import { z } from 'zod';

/**
 * /v1 API のレスポンス契約 — 機能設計書 付録A/B/C 準拠。
 */

/** 付録A: 無料検索レスポンス */
export const identifyRouteSchema = z.enum([
  'barcode_exact_match',
  'identifier_exact_match', // 型番・シリアル形式の完全一致
  'image_similarity',
  'cache_hit',
  'ocr_candidates',
  'unresolved',
]);
export type IdentifyRoute = z.infer<typeof identifyRouteSchema>;

export const freeSearchCandidateSchema = z.object({
  catalog_item_id: z.string(),
  display_name: z.string(),
  confidence: z.number().min(0).max(1),
  matched_by: z.array(z.enum(['jan', 'identifier', 'ocr_label', 'image_similarity', 'cache'])),
});

export const freeSearchResponseSchema = z.object({
  artifact_id: z.string(),
  route: identifyRouteSchema,
  candidates: z.array(freeSearchCandidateSchema),
  detected: z.object({
    texts: z.array(z.string()).default([]),
    barcodes: z.array(z.string()).default([]),
  }),
  search_queries: z.array(z.string()).default([]),
  scope_notice: z.string(),
});
export type FreeSearchResponse = z.infer<typeof freeSearchResponseSchema>;

/** 付録B: 調査見積りレスポンス */
export const plannedWorkItemSchema = z.object({
  lane: z.string(),
  task: z.string(),
  units: z.number().int().positive(),
});

export const quoteResponseSchema = z.object({
  quote_id: z.string(),
  artifact_id: z.string(),
  mode: z.enum(['ai_recommended', 'stepwise', 'bulk', 'direct']),
  target_level: z.number().int().min(1).max(5),
  points: z.number().int().positive(),
  expires_at: z.string(),
  planned_work: z.array(plannedWorkItemSchema),
  billing_notice: z.string(),
});
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;

/** 付録C: レポート最小構造 */
export const valuationSchema = z.object({
  status: z.enum(['estimated', 'insufficient_evidence', 'withheld']),
  range: z
    .object({
      low: z.number(),
      median: z.number(),
      high: z.number(),
      currency: z.string().length(3),
    })
    .nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  sample_size: z.number().int().min(0).default(0),
  as_of: z.string().nullable(),
});

export const reportSchema = z
  .object({
    report_id: z.string(),
    version: z.number().int().positive(),
    identification: z.object({ candidate: z.string().nullable(), confidence: z.number().min(0).max(1) }),
    information_completeness: z.number().min(0).max(1),
    valuation: valuationSchema,
    authenticity: z.object({
      status: z.enum(['consistent', 'contradiction', 'unconfirmed', 'undeterminable', 'not_evaluated']),
      supporting_features: z.array(z.string()).default([]),
      contradictions: z.array(z.string()).default([]),
      missing_checks: z.array(z.string()).default([]),
    }),
    claims: z.array(z.object({ claim_id: z.string(), evidence_ids: z.array(z.string()) })),
    next_actions: z.array(
      z.object({
        type: z.enum(['capture', 'measure', 'answer', 'upgrade_level', 'stop_recommended', 'expert_review']),
        view: z.string().optional(),
        cost_points: z.number().int().min(0).default(0),
      }),
    ),
  })
  .superRefine((report, ctx) => {
    // §10.3-5: 根拠不足なら金額を出さない
    if (report.valuation.status !== 'estimated' && report.valuation.range !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'valuation.range must be null unless status=estimated (§10.3 根拠不足時は金額を出さない)',
      });
    }
  });
export type Report = z.infer<typeof reportSchema>;

/** §12.3 進行イベント */
export const investigationEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('investigation.started'), id: z.string(), level: z.number(), task_count: z.number() }),
  z.object({ type: z.literal('task.started'), task_id: z.string(), lane: z.string(), label: z.string() }),
  z.object({
    type: z.literal('task.progress'),
    task_id: z.string(),
    completed_units: z.number(),
    total_units: z.number(),
  }),
  z.object({
    type: z.literal('task.completed'),
    task_id: z.string(),
    finding_count: z.number(),
    source_count: z.number(),
  }),
  z.object({
    type: z.literal('input.required'),
    questions: z.array(z.unknown()),
    reason: z.string(),
    deadline: z.string().nullable(),
  }),
  z.object({ type: z.literal('investigation.partial'), missing_lanes: z.array(z.string()), report_id: z.string() }),
  z.object({ type: z.literal('investigation.completed'), report_id: z.string(), committed_points: z.number() }),
  z.object({
    type: z.literal('investigation.failed'),
    error_code: z.string(),
    refundable: z.boolean(),
    retryable: z.boolean(),
  }),
]);
export type InvestigationEvent = z.infer<typeof investigationEventSchema>;
