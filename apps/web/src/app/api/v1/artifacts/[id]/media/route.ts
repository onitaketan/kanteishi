import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthedUser, supabaseServer } from '@/lib/supabase/server';
import { apiError, notFound, unauthorized } from '@/lib/api/respond';

/**
 * POST /v1/artifacts/{id}/media — アップロード完了後のメタ登録。
 * ブラウザ側AG-00(prepare.ts)で計算した sha256 / phash / 寸法を artifact_media に保存し、
 * 端末内検出(barcode)があれば media_annotations に記録する。
 */
const bodySchema = z.object({
  storage_key: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  phash: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .nullish(),
  width: z.number().int().positive().max(20000).nullish(),
  height: z.number().int().positive().max(20000).nullish(),
  view_type: z
    .enum(['front', 'back', 'bottom', 'top', 'side', 'mark', 'label', 'box', 'detail', 'other'])
    .default('other'),
  barcodes: z.array(z.string().max(64)).max(8).default([]),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const db = supabaseServer();
  const user = await getAuthedUser(db);
  if (!user) return unauthorized();

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(400, 'invalid_request', parsed.error.message);
  const body = parsed.data;

  // キーの所有者/対象整合(署名URLと同じ規約)を検証
  if (!body.storage_key.startsWith(`${user.id}/${params.id}/`)) {
    return apiError(403, 'forbidden', 'storage_key が対象と一致しません');
  }

  const { data: artifact } = await db.from('artifacts').select('id').eq('id', params.id).maybeSingle();
  if (!artifact) return notFound();

  const { data: media, error } = await db
    .from('artifact_media')
    .insert({
      artifact_id: params.id,
      view_type: body.view_type,
      storage_key: body.storage_key,
      sha256: body.sha256,
      phash: body.phash ?? null,
      width: body.width ?? null,
      height: body.height ?? null,
    })
    .select('id')
    .single();
  if (error) return apiError(500, 'persist_failed', error.message);

  if (body.barcodes.length > 0) {
    await db.from('media_annotations').insert(
      body.barcodes.map((code) => ({
        media_id: media.id,
        type: 'barcode',
        text: code,
        source: 'client',
      })),
    );
  }

  return NextResponse.json({ id: media.id }, { status: 201 });
}
