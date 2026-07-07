import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthedUser, supabaseServer } from '@/lib/supabase/server';
import { apiError, notFound, unauthorized } from '@/lib/api/respond';
import { runFastResolver } from '@/lib/identify/fast-resolver';
import { supabaseCatalogLookup } from '@/lib/identify/catalog-lookup-supabase';

/**
 * POST /v1/artifacts/{id}/identify — 無料検索開始(§12.1)。ゲスト可・所有者のみ。
 * v0: AG-01 Fast Resolver(決定的照合)のみ。idempotency_key 必須。
 * 画像ハッシュと端末内検出はDB(artifact_media/media_annotations)を正本として使い、
 * クライアント送信値は補助入力に留める。
 * TODO(W3): 画像近傍検索フォールバック、クラウドOCR、無料回数レート制限
 */

const bodySchema = z.object({
  idempotency_key: z.string().min(8),
  barcodes: z.array(z.string().max(64)).max(16).default([]),
  ocr_texts: z.array(z.string().max(2000)).max(16).default([]),
  image_hashes: z.array(z.string().max(64)).max(16).default([]),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const db = supabaseServer();
  const user = await getAuthedUser(db);
  if (!user) return unauthorized();

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return apiError(400, 'invalid_request', parsed.error.message);
  }
  const { idempotency_key, barcodes, ocr_texts, image_hashes } = parsed.data;

  // RLS + 明示チェック: 所有者以外は404
  const { data: artifact } = await db
    .from('artifacts')
    .select('id, owner_user_id')
    .eq('id', params.id)
    .maybeSingle();
  if (!artifact || artifact.owner_user_id !== user.id) return notFound();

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

  // DBを正本に入力を組み立てる(アップロード済みメディアのハッシュ+端末内検出バーコード)
  const { data: mediaRows } = await db
    .from('artifact_media')
    .select('id, sha256, phash')
    .eq('artifact_id', params.id);
  const media = mediaRows ?? [];

  const mediaIds = media.map((m) => m.id);
  let detectedBarcodes: string[] = [];
  if (mediaIds.length > 0) {
    const { data: annotations } = await db
      .from('media_annotations')
      .select('text')
      .in('media_id', mediaIds)
      .eq('type', 'barcode');
    detectedBarcodes = (annotations ?? []).map((a) => a.text).filter((t): t is string => Boolean(t));
  }

  const allBarcodes = [...new Set([...detectedBarcodes, ...barcodes])];
  const allHashes = [
    ...new Set([...media.map((m) => m.sha256), ...media.flatMap((m) => (m.phash ? [m.phash] : [])), ...image_hashes]),
  ];

  const result = await runFastResolver(
    { artifactId: params.id, barcodes: allBarcodes, ocrTexts: ocr_texts, imageHashes: allHashes },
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
    return apiError(500, 'persist_failed', runError.message);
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
