'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { prepareImage, type PreparedImage } from '@/lib/media/prepare';

/**
 * C-01/02/03 カメラ→撮影確認→対象セット(v1)。
 * 写真1〜8枚(FR-01)。各写真: EXIF除去+圧縮(AG-00一次)→zxingでJAN読取→対象セットへ。
 * 「この内容で調べる」で ゲスト含む認証→artifact作成→署名URLアップロード→identify(L0)→F-01へ。
 * W3: getUserMediaライブプレビュー・ガイド枠・画質スコア判定。
 */

interface ShotItem {
  id: string;
  prepared: PreparedImage;
  previewUrl: string;
  barcodes: string[];
}

type FlowStatus = 'idle' | 'reading' | 'submitting';

const MAX_SHOTS = 8;

async function readBarcodes(blob: Blob): Promise<string[]> {
  try {
    const { readBarcodesFromImageFile } = await import('zxing-wasm/reader');
    const results = await readBarcodesFromImageFile(new File([blob], 'shot.jpg', { type: 'image/jpeg' }), {
      formats: ['EAN-13', 'EAN-8', 'UPC-A', 'Code128', 'QRCode'],
    });
    return results.filter((r) => r.isValid).map((r) => r.text);
  } catch {
    return [];
  }
}

/** 未ログインならゲスト(匿名)セッションを開始。無効化されていれば /login へ誘導。 */
async function ensureSession(): Promise<{ ok: true } | { ok: false; reason: string }> {
  const db = supabaseBrowser();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (user) return { ok: true };
  const { error } = await db.auth.signInAnonymously();
  if (error) {
    return { ok: false, reason: error.message.includes('disabled') ? 'guest_disabled' : error.message };
  }
  return { ok: true };
}

export default function CapturePage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [status, setStatus] = useState<FlowStatus>('idle');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onFiles = useCallback(async (files: FileList) => {
    setStatus('reading');
    setError(null);
    try {
      const selected = [...files].slice(0, MAX_SHOTS);
      for (const file of selected) {
        const prepared = await prepareImage(file);
        const barcodes = await readBarcodes(prepared.blob);
        setShots((prev) =>
          prev.length >= MAX_SHOTS
            ? prev
            : [
                ...prev,
                {
                  id: crypto.randomUUID(),
                  prepared,
                  previewUrl: URL.createObjectURL(prepared.blob),
                  barcodes,
                },
              ],
        );
      }
    } catch (e) {
      console.error(e);
      setError('画像の読み込みに失敗しました。別の写真でお試しください。');
    } finally {
      setStatus('idle');
    }
  }, []);

  const removeShot = (id: string) =>
    setShots((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((s) => s.id !== id);
    });

  const submit = useCallback(async () => {
    if (shots.length === 0) return;
    setStatus('submitting');
    setError(null);
    try {
      setProgress('準備中…');
      const session = await ensureSession();
      if (!session.ok) {
        if (session.reason === 'guest_disabled') {
          router.push('/login?next=/capture');
          return;
        }
        throw new Error(session.reason);
      }

      setProgress('対象を登録中…');
      const artifactRes = await fetch('/api/v1/artifacts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!artifactRes.ok) throw new Error(`artifact作成に失敗 (${artifactRes.status})`);
      const { id: artifactId } = (await artifactRes.json()) as { id: string };

      const db = supabaseBrowser();
      for (const [i, shot] of shots.entries()) {
        setProgress(`写真をアップロード中… (${i + 1}/${shots.length})`);

        const urlRes = await fetch(`/api/v1/artifacts/${artifactId}/media/upload-url`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content_type: 'image/jpeg' }),
        });
        if (!urlRes.ok) throw new Error(`アップロードURL発行に失敗 (${urlRes.status})`);
        const { storage_key, token } = (await urlRes.json()) as { storage_key: string; token: string };

        const { error: uploadErr } = await db.storage
          .from('original')
          .uploadToSignedUrl(storage_key, token, shot.prepared.blob, { contentType: 'image/jpeg' });
        if (uploadErr) throw new Error(`アップロードに失敗: ${uploadErr.message}`);

        const mediaRes = await fetch(`/api/v1/artifacts/${artifactId}/media`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            storage_key,
            sha256: shot.prepared.sha256,
            phash: shot.prepared.phash,
            width: shot.prepared.width,
            height: shot.prepared.height,
            view_type: i === 0 ? 'front' : 'other',
            barcodes: shot.barcodes,
          }),
        });
        if (!mediaRes.ok) throw new Error(`メディア登録に失敗 (${mediaRes.status})`);
      }

      setProgress('照合中…(データベース照合・AIは使いません)');
      const identifyRes = await fetch(`/api/v1/artifacts/${artifactId}/identify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idempotency_key: crypto.randomUUID() }),
      });
      if (!identifyRes.ok) throw new Error(`照合に失敗 (${identifyRes.status})`);

      router.push(`/artifacts/${artifactId}`);
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : '送信に失敗しました。通信環境をご確認ください。');
      setStatus('idle');
    }
  }, [router, shots]);

  const detectedBarcodes = [...new Set(shots.flatMap((s) => s.barcodes))];

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <h1 className="text-xl font-bold">撮影する</h1>
      <p className="mt-1 text-sm opacity-70">
        正面・裏・底面・刻印など、わかる部分を撮ってください(最大{MAX_SHOTS}枚)
      </p>

      {shots.length > 0 && (
        <ul className="mt-6 grid grid-cols-4 gap-2">
          {shots.map((shot) => (
            <li key={shot.id} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shot.previewUrl} alt="撮影した写真" className="aspect-square rounded-lg object-cover" />
              {shot.barcodes.length > 0 && (
                <span className="absolute bottom-1 left-1 rounded bg-ink/80 px-1 text-[9px] text-parchment">JAN</span>
              )}
              <button
                onClick={() => removeShot(shot.id)}
                aria-label="この写真を削除"
                className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[10px] text-parchment"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      {shots.length < MAX_SHOTS && (
        <button
          onClick={() => inputRef.current?.click()}
          disabled={status !== 'idle'}
          className="mt-6 flex h-32 items-center justify-center rounded-2xl border-2 border-dashed border-ink/30 text-sm disabled:opacity-50"
        >
          {status === 'reading' ? '読み取り中…' : shots.length === 0 ? 'タップして撮影 / 写真を選択' : '写真を追加'}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void onFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {detectedBarcodes.length > 0 && (
        <section className="mt-4 rounded-xl bg-white/60 p-4 text-sm">
          <h2 className="font-semibold">検出したコード</h2>
          <ul className="mt-2 space-y-1">
            {detectedBarcodes.map((b) => (
              <li key={b} className="font-mono">
                JAN/コード: {b}
              </li>
            ))}
          </ul>
        </section>
      )}

      {shots.length > 0 && (
        <button
          onClick={() => void submit()}
          disabled={status === 'submitting'}
          className="mt-6 rounded-2xl bg-ink py-4 text-base font-semibold text-parchment shadow-lg transition active:scale-95 disabled:opacity-60"
        >
          {status === 'submitting' ? progress || '送信中…' : 'この内容で調べる(無料)'}
        </button>
      )}

      {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <p className="mt-auto pt-8 text-center text-[11px] leading-relaxed opacity-40">
        写真は照合のためだけに使われ、位置情報(EXIF)は端末内で除去されます
      </p>
    </main>
  );
}
