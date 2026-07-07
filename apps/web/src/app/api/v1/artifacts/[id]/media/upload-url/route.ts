import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthedUser, supabaseServer } from '@/lib/supabase/server';
import { apiError, notFound, unauthorized } from '@/lib/api/respond';

/**
 * POST /v1/artifacts/{id}/media/upload-url — 署名アップロードURL発行(§12.1)。
 * キーは {userId}/{artifactId}/{uuid}.jpg。storage RLS(0011)が所有者プレフィックスを強制。
 * DBにはキーとハッシュのみ保存(§11.1)— 画素はStorageにしか置かない。
 */
const bodySchema = z.object({
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const db = supabaseServer();
  const user = await getAuthedUser(db);
  if (!user) return unauthorized();

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return apiError(400, 'invalid_request', parsed.error.message);

  // RLSで自分のartifactしか見えない = 他人のIDなら404
  const { data: artifact } = await db.from('artifacts').select('id').eq('id', params.id).maybeSingle();
  if (!artifact) return notFound();

  const ext = parsed.data.content_type === 'image/jpeg' ? 'jpg' : parsed.data.content_type.slice('image/'.length);
  const storageKey = `${user.id}/${params.id}/${crypto.randomUUID()}.${ext}`;

  const { data, error } = await db.storage.from('original').createSignedUploadUrl(storageKey);
  if (error) return apiError(500, 'sign_failed', error.message);

  return NextResponse.json({
    storage_key: storageKey,
    token: data.token,
    signed_url: data.signedUrl,
  });
}
