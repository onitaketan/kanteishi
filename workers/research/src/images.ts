import type { Db } from './db';

/**
 * エージェントへ渡す画像の取得。
 * 外部AIへ送信する前に EXIF 除去済みの派生を使うこと(§17.2)。
 * v0では原本(アップロード時にクライアント側でEXIF除去済み)を使用する。
 */

export interface AgentImage {
  viewType: string;
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
}

export type ImageLoader = (artifactId: string) => Promise<AgentImage[]>;

export type StorageFetcher = (storageKey: string) => Promise<{ base64: string; mediaType: AgentImage['mediaType'] }>;

function mediaTypeFromKey(key: string): AgentImage['mediaType'] {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/** artifact_media をDBから引き、Storageから取得するローダー */
export function pgImageLoader(db: Db, fetchObject: StorageFetcher, maxImages = 8): ImageLoader {
  return async (artifactId) => {
    const r = await db.query(
      `select view_type, storage_key from artifact_media where artifact_id = $1 order by created_at limit $2`,
      [artifactId, maxImages],
    );
    const images: AgentImage[] = [];
    for (const row of r.rows) {
      const obj = await fetchObject(row.storage_key);
      images.push({ viewType: row.view_type, mediaType: obj.mediaType, base64: obj.base64 });
    }
    return images;
  };
}

/** Supabase Storage 実装(storage_key = "<bucket>/<path>") */
export function supabaseStorageFetcher(supabaseUrl: string, serviceRoleKey: string): StorageFetcher {
  return async (storageKey) => {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/${storageKey}`, {
      headers: { Authorization: `Bearer ${serviceRoleKey}` },
    });
    if (!res.ok) throw new Error(`storage fetch failed (${res.status}): ${storageKey}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { base64: buf.toString('base64'), mediaType: mediaTypeFromKey(storageKey) };
  };
}
