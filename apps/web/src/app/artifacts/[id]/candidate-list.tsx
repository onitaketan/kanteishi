'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

/**
 * F-02 候補比較・確定。確定=POST /v1/artifacts/{id}/candidate。
 * 「詳しく調査」はR-01(W5)接続までプレースホルダ。
 */

interface Candidate {
  catalog_item_id: string | null;
  display_name: string;
  confidence: number;
  matched_by: string[];
  selected_by_user: boolean;
}

const MATCH_LABEL: Record<string, string> = {
  jan: 'JAN一致',
  identifier: '型番一致',
  ocr_label: '文字一致',
  image_similarity: '画像類似',
  cache: '確定履歴',
};

export function CandidateList(props: {
  artifactId: string;
  runId: string;
  canonicalCandidateId: string | null;
  candidates: Candidate[];
  searchQueries: string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async (catalogItemId: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/artifacts/${props.artifactId}/candidate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ catalog_item_id: catalogItemId, run_id: props.runId }),
      });
      if (!res.ok) throw new Error(`確定に失敗しました (${res.status})`);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '確定に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="mt-6">
        <h2 className="text-sm font-semibold opacity-60">候補 ({props.candidates.length})</h2>
        {props.candidates.length === 0 && (
          <p className="mt-3 rounded-xl bg-white/60 p-4 text-sm opacity-70">
            データベース一致はありませんでした。下の検索リンクから探すか、詳しく調査(準備中)をご利用ください。
          </p>
        )}
        <ul className="mt-3 space-y-3">
          {props.candidates.map((c) => {
            const isConfirmed = c.catalog_item_id !== null && c.catalog_item_id === props.canonicalCandidateId;
            return (
              <li key={`${c.catalog_item_id}-${c.display_name}`} className="rounded-xl bg-white/70 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{c.display_name}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.matched_by.map((m) => (
                        <span key={m} className="rounded-full bg-ink/10 px-2 py-0.5 text-[10px]">
                          {MATCH_LABEL[m] ?? m}
                        </span>
                      ))}
                      <span className="rounded-full bg-ink/10 px-2 py-0.5 text-[10px]">
                        一致度 {(c.confidence * 100).toFixed(0)}%
                      </span>
                    </div>
                  </div>
                  {isConfirmed ? (
                    <span className="shrink-0 rounded-full bg-emerald-700 px-3 py-1 text-xs font-semibold text-white">
                      確定済み
                    </span>
                  ) : (
                    <button
                      onClick={() => void confirm(c.catalog_item_id)}
                      disabled={busy || c.catalog_item_id === null}
                      className="shrink-0 rounded-full bg-ink px-3 py-1 text-xs font-semibold text-parchment disabled:opacity-50"
                    >
                      これに確定
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {props.searchQueries.length > 0 && (
        <section className="mt-6">
          <h2 className="text-sm font-semibold opacity-60">自分で検索(無料)</h2>
          <ul className="mt-2 space-y-2">
            {props.searchQueries.map((q) => (
              <li key={q}>
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(q)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-xl border border-ink/20 bg-white/50 px-4 py-3 text-sm"
                >
                  🔍 {q}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6">
        <button
          disabled
          title="詳細調査(ポイント)はW5で公開予定"
          className="w-full rounded-2xl border-2 border-ink/20 py-4 text-base font-semibold opacity-40"
        >
          詳しく調査する(ポイント)— 準備中
        </button>
        <p className="mt-2 text-center text-[11px] opacity-50">
          ポイントは追加検索・比較・根拠収集の調査工数に使われます(価値額への課金ではありません)
        </p>
      </section>

      <div className="mt-4 flex justify-between text-sm">
        <Link href="/capture" className="underline opacity-70">
          もう一度撮影する
        </Link>
        <Link href="/" className="underline opacity-70">
          ホームへ
        </Link>
      </div>

      {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </>
  );
}
