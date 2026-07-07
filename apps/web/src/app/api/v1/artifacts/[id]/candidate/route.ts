import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthedUser, supabaseServer } from '@/lib/supabase/server';
import { apiError, notFound, unauthorized } from '@/lib/api/respond';

/**
 * POST /v1/artifacts/{id}/candidate — 候補の確定/訂正(§12.1 / F-02)。
 * canonical_candidate_id を設定し status を identified へ。
 * 確定結果は catalog キャッシュ(byImageHash)の材料になる(設計書「使うほど賢くなる」構造)。
 */
const bodySchema = z.object({
  catalog_item_id: z.string().uuid().nullable(), // null = 「どれでもない」(訂正)
  run_id: z.string().uuid().optional(),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const db = supabaseServer();
  const user = await getAuthedUser(db);
  if (!user) return unauthorized();

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(400, 'invalid_request', parsed.error.message);
  const { catalog_item_id, run_id } = parsed.data;

  const { data: artifact } = await db
    .from('artifacts')
    .select('id, owner_user_id')
    .eq('id', params.id)
    .maybeSingle();
  if (!artifact || artifact.owner_user_id !== user.id) return notFound();

  const { error } = await db
    .from('artifacts')
    .update({
      canonical_candidate_id: catalog_item_id,
      status: catalog_item_id ? 'identified' : 'draft',
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.id);
  if (error) return apiError(500, 'persist_failed', error.message);

  if (run_id && catalog_item_id) {
    await db
      .from('item_candidates')
      .update({ selected_by_user: true })
      .eq('run_id', run_id)
      .eq('catalog_item_id', catalog_item_id);
  }

  return NextResponse.json({ artifact_id: params.id, canonical_candidate_id: catalog_item_id });
}
