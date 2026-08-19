import { describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { buildClaudeExecutors } from './claude-executors';
import type { AgentContext } from './executor';

/** messages.parse をモックした疑似クライアント */
function mockClient(parsedOutput: unknown, stopReason = 'end_turn') {
  const parse = vi.fn(async (_req: unknown) => ({
    parsed_output: parsedOutput,
    stop_reason: stopReason,
    stop_details: stopReason === 'refusal' ? { type: 'refusal', category: 'test', explanation: '' } : null,
    usage: { input_tokens: 1200, output_tokens: 300 },
    content: [],
  }));
  return { client: { messages: { parse } } as unknown as Anthropic, parse };
}

const ctx: AgentContext = {
  investigationId: '12345678-0000-0000-0000-000000000000',
  artifactId: 'art-1',
  taskKey: 'catalog',
  targetLevel: 1,
  categoryCode: 'whisky',
  upstream: {},
};

const loadImages = async () => [
  { viewType: 'front', mediaType: 'image/jpeg' as const, base64: 'aGVsbG8=' },
  { viewType: 'back_label', mediaType: 'image/jpeg' as const, base64: 'aGVsbG8=' },
];

describe('buildClaudeExecutors', () => {
  it('AG-05: 候補→identification_candidate claim(根拠=画像view、重要度=important)', async () => {
    const { client, parse } = mockClient({
      candidates: [
        {
          name: '山崎 18年 700ml',
          brand: 'サントリー',
          series_or_model: null,
          era_or_year: '2010年代',
          confidence: 0.8,
          supporting_views: ['front'],
          distinguishing_check: '裏ラベルの輸入表記の有無',
        },
      ],
      category_guess: 'whisky',
      missing_information: ['キャップ封緘の接写'],
    });
    const registry = buildClaudeExecutors({ client, loadImages });
    const out = await registry.AG05_catalog_specialist!(ctx);

    expect(out.claims).toHaveLength(1);
    expect(out.claims[0]?.claim_type).toBe('identification_candidate');
    expect(out.claims[0]?.evidence_ids).toEqual(['ev_media_front']);
    expect(out.claims[0]?.materiality).toBe('important');
    expect(out.missing_information).toContain('キャップ封緘の接写');
    expect(out.cost.model_units).toBeCloseTo(1.5);

    // リクエスト形状: 画像2枚+指示テキスト、構造化出力指定
    const req = parse.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(req.model).toBe('claude-opus-5');
    const content = (req.messages as Array<{ content: Array<{ type: string }> }>)[0]!.content;
    expect(content.filter((b) => b.type === 'image')).toHaveLength(2);
    expect(req.output_config).toBeDefined();
  });

  it('AG-04: 識別子はimportant・テキストはinformational', async () => {
    const { client } = mockClient({
      texts: [{ text: 'SUNTORY', kind: 'logo', view: 'front', alternates: [], confidence: 0.9 }],
      identifiers: [{ type: 'jan', value: '4901777000000', view: 'back_label', confidence: 0.85 }],
      missing_information: [],
    });
    const registry = buildClaudeExecutors({ client, loadImages });
    const out = await registry.AG04_mark_ocr_analyst!(ctx);
    const important = out.claims.filter((c) => c.materiality === 'important');
    expect(important).toHaveLength(1);
    expect(important[0]?.claim_type).toBe('detected_identifier');
  });

  it('拒否応答(refusal)は例外→ジョブリトライに乗る', async () => {
    const { client } = mockClient(null, 'refusal');
    const registry = buildClaudeExecutors({ client, loadImages });
    await expect(registry.AG03_visual_analyst!(ctx)).rejects.toThrow(/拒否/);
  });

  it('画像ゼロは実行前に失敗(無駄なAPI呼び出しをしない)', async () => {
    const { client, parse } = mockClient({});
    const registry = buildClaudeExecutors({ client, loadImages: async () => [] });
    await expect(registry.AG05_catalog_specialist!(ctx)).rejects.toThrow(/画像があ りません|画像がありません/);
    expect(parse).not.toHaveBeenCalled();
  });
});
