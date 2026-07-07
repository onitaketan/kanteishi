import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthedUser, supabaseServer } from '@/lib/supabase/server';
import { apiError, unauthorized } from '@/lib/api/respond';

/**
 * POST /v1/artifacts — 調査対象の作成(§12.1)。ゲスト(匿名認証)可。
 * RLS: artifacts_owner (owner_user_id = auth.uid()) が insert を検証。
 */
const bodySchema = z.object({
  category_code: z.string().max(64).optional(),
  title: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  const db = supabaseServer();
  const user = await getAuthedUser(db);
  if (!user) return unauthorized();

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return apiError(400, 'invalid_request', parsed.error.message);
  }

  let categoryId: string | null = null;
  if (parsed.data.category_code) {
    const { data: category } = await db
      .from('categories')
      .select('id')
      .eq('code', parsed.data.category_code)
      .maybeSingle();
    categoryId = category?.id ?? null;
  }

  const { data, error } = await db
    .from('artifacts')
    .insert({
      owner_user_id: user.id,
      category_id: categoryId,
      title: parsed.data.title ?? null,
    })
    .select('id, status, created_at')
    .single();

  if (error) return apiError(500, 'persist_failed', error.message);
  return NextResponse.json(data, { status: 201 });
}
