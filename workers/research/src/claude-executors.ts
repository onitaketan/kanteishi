import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod/v4'; // zodOutputFormat は zod v4 インターフェースを要求する
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { AgentRunOutput } from '@kanteishi/shared';
import { validateOutput, type AgentContext, type ExecutorRegistry } from './executor';
import type { AgentImage, ImageLoader } from './images';

/**
 * Claude API 実行器 — AG-03 Visual Analyst / AG-04 Mark-OCR Analyst / AG-05 Catalog Specialist。
 * - 構造化出力: client.messages.parse + zodOutputFormat(§9.3 出力契約を強制)
 * - 表現規則(§1.3): 断定しない。候補・確率・確認点のみを返すようプロンプトで固定
 * - 根拠(P5): 画像由来の主張は supporting_views で根拠画像を指し、evidence_id へ変換する
 */

const COMMON_RULES = `あなたは「鑑定士」アプリの調査エージェントです。厳守事項:
- 断定しない。「本物です」「〜です」ではなく候補・可能性・確認点として返す
- 見えないもの・不確かなものを推測で埋めない。分からなければ missing_information に挙げる
- 各主張には必ず supporting_views(根拠となった画像のview名)を付ける
- confidence は保守的に付ける(確証がなければ0.5未満)`;

/** 画像→コンテンツブロック。evidence_id は 'ev_media_<view>' 規約 */
function imageBlocks(images: AgentImage[]): Anthropic.ContentBlockParam[] {
  const blocks: Anthropic.ContentBlockParam[] = [];
  for (const img of images) {
    blocks.push({ type: 'text', text: `[view: ${img.viewType}]` });
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType, data: img.base64 },
    });
  }
  return blocks;
}

function evidenceIds(views: string[]): string[] {
  return views.map((v) => `ev_media_${v}`);
}

function modelUnits(usage: { input_tokens: number; output_tokens: number } | undefined): number {
  if (!usage) return 0;
  return Number(((usage.input_tokens + usage.output_tokens) / 1000).toFixed(3));
}

// ---- 出力スキーマ(モデルに強制する形) ----

const visualSchema = z.object({
  observations: z.array(
    z.object({
      aspect: z.enum(['shape', 'print', 'material', 'condition', 'packaging', 'other']),
      description: z.string(),
      supporting_views: z.array(z.string()),
      confidence: z.number().min(0).max(1),
    }),
  ),
  quality_issues: z.array(z.string()),
  missing_information: z.array(z.string()),
});

const markOcrSchema = z.object({
  texts: z.array(
    z.object({
      text: z.string(),
      kind: z.enum(['label', 'mark', 'serial', 'logo', 'copyright', 'other']),
      view: z.string(),
      alternates: z.array(z.string()),
      confidence: z.number().min(0).max(1),
    }),
  ),
  identifiers: z.array(
    z.object({
      type: z.enum(['jan', 'model_number', 'serial', 'isbn', 'other']),
      value: z.string(),
      view: z.string(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  missing_information: z.array(z.string()),
});

const catalogSchema = z.object({
  candidates: z.array(
    z.object({
      name: z.string(),
      brand: z.string().nullable(),
      series_or_model: z.string().nullable(),
      era_or_year: z.string().nullable(),
      confidence: z.number().min(0).max(1),
      supporting_views: z.array(z.string()),
      distinguishing_check: z.string(),
    }),
  ),
  category_guess: z.string().nullable(),
  missing_information: z.array(z.string()),
});

export interface ClaudeExecutorOptions {
  client?: Anthropic;
  model?: string;
  loadImages: ImageLoader;
  maxTokens?: number;
}

export function buildClaudeExecutors(opts: ClaudeExecutorOptions): ExecutorRegistry {
  const client = opts.client ?? new Anthropic();
  const model = opts.model ?? 'claude-opus-5';
  const maxTokens = opts.maxTokens ?? 16000;

  async function callWithImages<T>(
    ctx: AgentContext,
    schema: z.ZodType<T>,
    instruction: string,
  ): Promise<{ parsed: T; units: number }> {
    const images = await opts.loadImages(ctx.artifactId);
    if (images.length === 0) throw new Error(`対象画像がありません: artifact=${ctx.artifactId}`);
    const response = await client.messages.parse({
      model,
      max_tokens: maxTokens,
      system: COMMON_RULES,
      messages: [
        {
          role: 'user',
          content: [
            ...imageBlocks(images),
            {
              type: 'text',
              text: `カテゴリ候補: ${ctx.categoryCode ?? '不明'}\n\n${instruction}`,
            },
          ],
        },
      ],
      output_config: { format: zodOutputFormat(schema) },
    });
    if (response.stop_reason === 'refusal') {
      throw new Error(`モデルが応答を拒否しました: ${response.stop_details?.category ?? 'unknown'}`);
    }
    if (!response.parsed_output) {
      throw new Error('構造化出力のパースに失敗しました');
    }
    return { parsed: schema.parse(response.parsed_output), units: modelUnits(response.usage) };
  }

  return {
    AG03_visual_analyst: async (ctx): Promise<AgentRunOutput> => {
      const { parsed, units } = await callWithImages(
        ctx,
        visualSchema,
        '各画像から、形状・印刷・素材・状態・包装の観察結果を列挙してください。価値や真贋の判断はしないでください。',
      );
      return validateOutput({
        agent_run_id: `ar_vis_${ctx.investigationId.slice(0, 8)}`,
        claims: parsed.observations.map((o) => ({
          claim_type: 'visual_feature',
          value: { aspect: o.aspect, description: o.description },
          evidence_ids: evidenceIds(o.supporting_views),
          counter_evidence_ids: [],
          confidence: o.confidence,
          status: 'provisional',
          materiality: 'informational',
        })),
        missing_information: [...parsed.missing_information, ...parsed.quality_issues],
        cost: { model_units: units, search_calls: 0, ocr_calls: 0 },
      });
    },

    AG04_mark_ocr_analyst: async (ctx): Promise<AgentRunOutput> => {
      const { parsed, units } = await callWithImages(
        ctx,
        markOcrSchema,
        '画像内の文字・刻印・ラベル・ロゴ・型番/シリアル/JANを読み取ってください。読みが不確かな場合は alternates に代替候補を挙げてください。',
      );
      return validateOutput({
        agent_run_id: `ar_ocr_${ctx.investigationId.slice(0, 8)}`,
        claims: [
          ...parsed.texts.map((t) => ({
            claim_type: 'detected_text',
            value: { text: t.text, kind: t.kind, alternates: t.alternates },
            evidence_ids: evidenceIds([t.view]),
            counter_evidence_ids: [],
            confidence: t.confidence,
            status: 'provisional' as const,
            materiality: 'informational' as const,
          })),
          ...parsed.identifiers.map((id) => ({
            claim_type: 'detected_identifier',
            value: { type: id.type, value: id.value },
            evidence_ids: evidenceIds([id.view]),
            counter_evidence_ids: [],
            confidence: id.confidence,
            status: 'provisional' as const,
            materiality: 'important' as const,
          })),
        ],
        missing_information: parsed.missing_information,
        cost: { model_units: units, search_calls: 0, ocr_calls: 0 },
      });
    },

    AG05_catalog_specialist: async (ctx): Promise<AgentRunOutput> => {
      const upstreamHints = Object.values(ctx.upstream)
        .flatMap((o) => o.claims)
        .filter((c) => c.claim_type === 'detected_text' || c.claim_type === 'detected_identifier')
        .map((c) => JSON.stringify(c.value))
        .slice(0, 20)
        .join('\n');
      const { parsed, units } = await callWithImages(
        ctx,
        catalogSchema,
        `この品物が「何である可能性が高いか」の候補を最大5件、確度順に挙げてください。` +
          `各候補には、他候補と見分けるために次に確認すべき点(distinguishing_check)を必ず付けてください。\n` +
          (upstreamHints ? `検出済みの文字・識別子:\n${upstreamHints}` : ''),
      );
      return validateOutput({
        agent_run_id: `ar_cat_${ctx.investigationId.slice(0, 8)}`,
        claims: parsed.candidates.map((c) => ({
          claim_type: 'identification_candidate',
          value: {
            name: c.name,
            brand: c.brand,
            series_or_model: c.series_or_model,
            era_or_year: c.era_or_year,
            next_check: c.distinguishing_check,
          },
          evidence_ids: evidenceIds(c.supporting_views),
          counter_evidence_ids: [],
          confidence: c.confidence,
          status: 'provisional',
          materiality: 'important',
        })),
        missing_information: parsed.missing_information,
        cost: { model_units: units, search_calls: 0, ocr_calls: 0 },
      });
    },
  };
}
