import { describe, expect, it } from 'vitest';
import { quotePoints } from './quote';
import { LEVEL_POINTS } from './domain';
import { agentRunOutputSchema, validateEvidenceLinkage } from './agent-contract';
import { reportSchema } from './api-types';

describe('quotePoints (§7 レベル・ポイント設計)', () => {
  it('段階調査は+1レベルのincremental', () => {
    expect(quotePoints({ currentLevel: 0, targetLevel: 1, mode: 'stepwise' })).toBe(20);
    expect(quotePoints({ currentLevel: 1, targetLevel: 2, mode: 'stepwise' })).toBe(40);
    expect(quotePoints({ currentLevel: 2, targetLevel: 3, mode: 'stepwise' })).toBe(80);
  });

  it('段階調査で2レベル飛ばしはエラー', () => {
    expect(() => quotePoints({ currentLevel: 0, targetLevel: 2, mode: 'stepwise' })).toThrow();
  });

  it('直接実行は累計より割安 (L3直接120 < 段階累計140)', () => {
    const direct = quotePoints({ currentLevel: 0, targetLevel: 3, mode: 'bulk' });
    expect(direct).toBe(120);
    expect(direct).toBeLessThan(LEVEL_POINTS[3].cumulative);
  });

  it('途中まで段階実行済みなら差額請求(重複計画を省く §7.2)', () => {
    // L1済み(20P消費済み) → L3直接120 - 累計20 = 100
    expect(quotePoints({ currentLevel: 1, targetLevel: 3, mode: 'bulk' })).toBe(100);
  });

  it('現在レベル以下への見積りはエラー', () => {
    expect(() => quotePoints({ currentLevel: 3, targetLevel: 3, mode: 'bulk' })).toThrow();
  });
});

describe('agent output contract (§9.3 / P5 Evidence First)', () => {
  it('根拠のないimportant主張はパースで弾く', () => {
    const bad = {
      agent_run_id: 'ar_1',
      claims: [
        {
          claim_type: 'market_range',
          value: { low: 85000, high: 122000 },
          evidence_ids: [],
          counter_evidence_ids: [],
          confidence: 0.7,
          status: 'supported',
          materiality: 'important',
        },
      ],
      missing_information: [],
      cost: { model_units: 1, search_calls: 2, ocr_calls: 0 },
    };
    expect(agentRunOutputSchema.safeParse(bad).success).toBe(false);
  });

  it('insufficient_evidence なら根拠なしを許容(「根拠不足」状態 FR-07)', () => {
    const ok = {
      agent_run_id: 'ar_2',
      claims: [
        {
          claim_type: 'market_range',
          value: null,
          evidence_ids: [],
          counter_evidence_ids: [],
          confidence: 0.2,
          status: 'insufficient_evidence',
          materiality: 'important',
        },
      ],
      missing_information: ['比較事例が3件未満'],
      cost: { model_units: 1, search_calls: 4, ocr_calls: 0 },
    };
    const parsed = agentRunOutputSchema.safeParse(ok);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(validateEvidenceLinkage(parsed.data).ok).toBe(true);
    }
  });
});

describe('report schema (付録C / §10.3)', () => {
  const base = {
    report_id: 'rep_1',
    version: 1,
    identification: { candidate: '山崎 18年 700ml 旧ラベル候補', confidence: 0.9 },
    information_completeness: 0.74,
    authenticity: { status: 'unconfirmed', supporting_features: [], contradictions: [], missing_checks: ['裏ラベル接写'] },
    claims: [{ claim_id: 'cl_1', evidence_ids: ['ev_1'] }],
    next_actions: [{ type: 'capture', view: 'back_label', cost_points: 0 }],
  };

  it('根拠不足のときrangeがnullでなければ弾く(金額を出さない)', () => {
    const bad = {
      ...base,
      valuation: {
        status: 'insufficient_evidence',
        range: { low: 1, median: 2, high: 3, currency: 'JPY' },
        confidence: null,
        sample_size: 0,
        as_of: null,
      },
    };
    expect(reportSchema.safeParse(bad).success).toBe(false);
  });

  it('estimated + range は有効', () => {
    const ok = {
      ...base,
      valuation: {
        status: 'estimated',
        range: { low: 85000, median: 103000, high: 122000, currency: 'JPY' },
        confidence: 0.65,
        sample_size: 14,
        as_of: '2026-06-20',
      },
    };
    expect(reportSchema.safeParse(ok).success).toBe(true);
  });
});
