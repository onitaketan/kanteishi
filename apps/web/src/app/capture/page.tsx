'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * C-01 カメラ(v0) — ファイル選択+zxing-wasmによるJAN読取。
 * W3でgetUserMediaライブプレビュー・ガイド枠・画質判定・複数枚(対象セット C-03)を実装。
 */
export default function CapturePage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [barcodes, setBarcodes] = useState<string[]>([]);
  const [status, setStatus] = useState<'idle' | 'reading' | 'done' | 'error'>('idle');

  const onFile = useCallback(async (file: File) => {
    setStatus('reading');
    try {
      const { readBarcodesFromImageFile } = await import('zxing-wasm/reader');
      const results = await readBarcodesFromImageFile(file, {
        formats: ['EAN-13', 'EAN-8', 'UPC-A', 'Code128', 'QRCode'],
      });
      setBarcodes(results.filter((r) => r.isValid).map((r) => r.text));
      setStatus('done');
    } catch (e) {
      console.error(e);
      setStatus('error');
    }
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <h1 className="text-xl font-bold">撮影する</h1>
      <p className="mt-1 text-sm opacity-70">正面・裏・底面・刻印など、わかる部分を撮ってください</p>

      <button
        onClick={() => inputRef.current?.click()}
        className="mt-8 flex h-32 items-center justify-center rounded-2xl border-2 border-dashed border-ink/30 text-sm"
      >
        {status === 'reading' ? '読み取り中…' : 'タップして撮影 / 写真を選択'}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
        }}
      />

      {status === 'done' && (
        <section className="mt-6 rounded-xl bg-white/60 p-4 text-sm">
          <h2 className="font-semibold">検出結果</h2>
          {barcodes.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {barcodes.map((b) => (
                <li key={b} className="font-mono">
                  JAN/コード: {b}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 opacity-60">バーコードは見つかりませんでした(候補検索はOCR・画像照合で続行します)</p>
          )}
        </section>
      )}
      {status === 'error' && <p className="mt-6 text-sm text-red-700">読み取りに失敗しました。もう一度お試しください。</p>}
    </main>
  );
}
