import { reportSchema, type AgentRunOutput, type Report } from '@kanteishi/shared';

/**
 * AG-14 Report Composer v0 — 付録C構造のレポートを合成し、reportSchemaで検証する。
 * §10.3: 比較可能性が閾値未満なら金額を出さず「根拠不足」。
 * §1.3: 断定文を生成しない(候補・レンジ・区分のみ)。
 */
export function composeReport(params: {
  reportId: string;
  version: number;
  targetLevel: number;
  outputs: Record<string, AgentRunOutput>; // taskKey → output
}): Report {
  const { reportId, version, targetLevel, outputs } = params;
  const allClaims = Object.values(outputs).flatMap((o) => o.claims);

  const identification = allClaims
    .filter((c) => c.claim_type === 'identification_candidate')
    .sort((a, b) => b.confidence - a.confidence)[0];

  const completeness =
    (allClaims.find((c) => c.claim_type === 'information_completeness')?.value as { score?: number } | undefined)
      ?.score ?? 0.5;

  // 価値レンジ: market_range のsupported claimのみ採用。なければ根拠不足として金額を出さない
  const market = allClaims.find((c) => c.claim_type === 'market_range' && c.status === 'supported');
  const marketValue = market?.value as
    | { low: number; median: number; high: number; currency: string; sample_size?: number; as_of?: string }
    | undefined;

  const authenticity = allClaims.find((c) => c.claim_type === 'authenticity_assessment');
  const authenticityValue = authenticity?.value as
    | { status: string; supporting_features?: string[]; contradictions?: string[]; missing_checks?: string[] }
    | undefined;

  const nextCaptures = allClaims
    .filter((c) => c.claim_type === 'next_capture')
    .map((c) => ({
      type: 'capture' as const,
      view: String((c.value as { instruction?: string }).instruction ?? ''),
      cost_points: 0,
    }));

  const report: Report = reportSchema.parse({
    report_id: reportId,
    version,
    identification: {
      candidate: identification ? String((identification.value as { name?: string }).name ?? '') : null,
      confidence: identification?.confidence ?? 0,
    },
    information_completeness: completeness,
    valuation:
      market && marketValue
        ? {
            status: 'estimated',
            range: {
              low: marketValue.low,
              median: marketValue.median,
              high: marketValue.high,
              currency: marketValue.currency,
            },
            confidence: market.confidence,
            sample_size: marketValue.sample_size ?? 0,
            as_of: marketValue.as_of ?? null,
          }
        : {
            status: 'insufficient_evidence',
            range: null,
            confidence: null,
            sample_size: 0,
            as_of: null,
          },
    authenticity: {
      status: (authenticityValue?.status as never) ?? 'not_evaluated',
      supporting_features: authenticityValue?.supporting_features ?? [],
      contradictions: authenticityValue?.contradictions ?? [],
      missing_checks: authenticityValue?.missing_checks ?? [],
    },
    claims: allClaims
      .filter((c) => c.materiality === 'important')
      .map((c, i) => ({ claim_id: `cl_${i + 1}`, evidence_ids: c.evidence_ids })),
    next_actions: [
      ...nextCaptures,
      ...(targetLevel < 3
        ? [{ type: 'upgrade_level' as const, cost_points: 0 }]
        : []),
    ],
  });

  return report;
}
