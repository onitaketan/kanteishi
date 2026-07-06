import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { runFastResolver } from '@/lib/identify/fast-resolver';
import { supabaseCatalogLookup } from '@/lib/identify/catalog-lookup-supabase';

/**
 * POST /v1/artifacts/{id}/identify — 無料検索開始(§12.1)
 * v0: AG-01 Fast Resolver(決定的照合)のみ。idempotency_key 必須。
 * TODO(W3): 認証(owner検証)、端末内検出結果(media_annotations)の取り込み、
 *           画像近傍検索フォールバック、クラウドOCR
 */

const bodySchema = z.object({
  idempotency_key: z.string().min(8),
  barcodes: z.array(z.string()).default([]),
  ocr_texts: z.array(z.string()).default([]),
  image_hashes: z.array(z.string()).default([]),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_request', details: parsed.error.flatten() }, { status: 400 });
  }
  const { idempotency_key, barcodes, ocr_texts, image_hashes } = parsed.data;
  const db = supabaseAdmin();

  // 冪等: 同一キーの実行済みrunがあればその結果を返す(§12.4)
  const { data: existing } = await db
    .from('identification_runs')
    .select('id, route, detected, search_queries, status')
    .eq('idempotency_key', idempotency_key)
    .maybeSingle();

  if (existing) {
    const { data: candidates } = await db
      .from('item_candidates')
      .select('catalog_item_id, display_name, confidence, feature_matches_json')
      .eq('run_id', existing.id)
      .order('rank');
    return NextResponse.json({
      artifact_id: params.id,
      route: existing.route,
      candidates: (candidates ?? []).map((c) => ({
        catalog_item_id: c.catalog_item_id,
        display_name: c.display_name,
        confidence: Number(c.confidence),
        matched_by: c.feature_matches_json,
      })),
      detected: existing.detected,
      search_queries: existing.search_queries,
      scope_notice: '無料結果は公開検索の入口であり、相場・真贋・希少性の統合判断ではありません',
    });
  }

  const result = await runFastResolver(
    { artifactId: params.id, barcodes, ocrTexts: ocr_texts, imageHashes: image_hashes },
    supabaseCatalogLookup(db),
  );

  const { data: run, error: runError } = await db
    .from('identification_runs')
    .insert({
      artifact_id: params.id,
      route: result.route,
      status: 'done',
      detected: result.detected,
      search_queries: result.search_queries,
      cost_micro: 0, // 決定的照合のみ=外部AI原価ゼロ(FR-02)
      idempotency_key,
    })
    .select('id')
    .single();
  if (runError) {
    return NextResponse.json({ error: 'persist_failed', message: runError.message }, { status: 500 });
  }

  if (result.candidates.length > 0) {
    await db.from('item_candidates').insert(
      result.candidates.map((c, i) => ({
        run_id: run.id,
        catalog_item_id: c.catalog_item_id,
        display_name: c.display_name,
        rank: i + 1,
        confidence: c.confidence,
        feature_matches_json: c.matched_by,
      })),
    );
  }

  return NextResponse.json(result);
}
