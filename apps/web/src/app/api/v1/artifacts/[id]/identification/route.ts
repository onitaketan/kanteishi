import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser, supabaseServer } from '@/lib/supabase/server';
import { notFound, unauthorized } from '@/lib/api/respond';

/**
 * GET /v1/artifacts/{id}/identification — 最新の無料検索結果(§12.1)。
 * F-01の再表示・復帰用。RLSにより所有者のみ。
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const db = supabaseServer();
  const user = await getAuthedUser(db);
  if (!user) return unauthorized();

  const { data: run } = await db
    .from('identification_runs')
    .select('id, route, status, detected, search_queries, created_at')
    .eq('artifact_id', params.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!run) return notFound();

  const { data: candidates } = await db
    .from('item_candidates')
    .select('catalog_item_id, display_name, rank, confidence, feature_matches_json, selected_by_user')
    .eq('run_id', run.id)
    .order('rank');

  return NextResponse.json({
    artifact_id: params.id,
    run_id: run.id,
    route: run.route,
    status: run.status,
    detected: run.detected,
    search_queries: run.search_queries,
    candidates: (candidates ?? []).map((c) => ({
      catalog_item_id: c.catalog_item_id,
      display_name: c.display_name,
      confidence: Number(c.confidence),
      matched_by: c.feature_matches_json,
      selected_by_user: c.selected_by_user,
    })),
    scope_notice: '無料結果は公開検索の入口であり、相場・真贋・希少性の統合判断ではありません',
  });
}
