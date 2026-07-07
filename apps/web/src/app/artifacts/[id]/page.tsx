import { redirect, notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { FREE_SEARCH_SCOPE_NOTICE } from '@kanteishi/shared';
import { CandidateList } from './candidate-list';

/**
 * F-01/F-02 無料検索結果・候補比較。
 * §5.3: 一致経路(完全一致/キャッシュ/文字候補)を明示し、AI推論と誤解させない。
 * 候補確定(F-02)・自分で検索(検索リンク)・詳しく調査(W5でR-01へ接続)。
 */

const ROUTE_LABELS: Record<string, { label: string; description: string }> = {
  barcode_exact_match: {
    label: 'JANコード完全一致',
    description: '商品データベースとの完全一致です(AIによる推定ではありません)',
  },
  identifier_exact_match: {
    label: '型番・シリアル完全一致',
    description: '読み取った型番が商品データベースと完全一致しました(AIによる推定ではありません)',
  },
  image_similarity: { label: '画像類似', description: '見た目が似ている商品の候補です(確定ではありません)' },
  cache_hit: { label: '同一画像の確定履歴', description: '過去に同じ画像で確定された結果を再利用しています' },
  ocr_candidates: { label: '文字からの検索候補', description: '読み取った文字をもとにした検索の入口です' },
  unresolved: { label: '一致なし', description: 'データベースに一致がありません。検索リンクから手がかりを探せます' },
};

export default async function ArtifactPage({ params }: { params: { id: string } }) {
  const db = supabaseServer();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect(`/login?next=/artifacts/${params.id}`);

  const { data: artifact } = await db
    .from('artifacts')
    .select('id, status, canonical_candidate_id, title, created_at')
    .eq('id', params.id)
    .maybeSingle();
  if (!artifact) notFound();

  const { data: run } = await db
    .from('identification_runs')
    .select('id, route, detected, search_queries, created_at')
    .eq('artifact_id', params.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: candidates } = run
    ? await db
        .from('item_candidates')
        .select('catalog_item_id, display_name, rank, confidence, feature_matches_json, selected_by_user')
        .eq('run_id', run.id)
        .order('rank')
    : { data: [] };

  const routeInfo = run ? (ROUTE_LABELS[run.route] ?? ROUTE_LABELS.unresolved) : null;
  const detected = (run?.detected ?? {}) as { texts?: string[]; barcodes?: string[] };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <header>
        <h1 className="text-xl font-bold">無料検索の結果</h1>
        {routeInfo && (
          <div className="mt-3 rounded-xl bg-white/60 p-3">
            <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-parchment">
              {routeInfo.label}
            </span>
            <p className="mt-2 text-xs opacity-70">{routeInfo.description}</p>
          </div>
        )}
      </header>

      {!run && (
        <p className="mt-8 rounded-xl bg-white/60 p-4 text-sm opacity-70">
          まだ照合が実行されていません。撮影からやり直してください。
        </p>
      )}

      {run && (
        <CandidateList
          artifactId={params.id}
          runId={run.id}
          canonicalCandidateId={artifact.canonical_candidate_id}
          candidates={(candidates ?? []).map((c) => ({
            catalog_item_id: c.catalog_item_id,
            display_name: c.display_name,
            confidence: Number(c.confidence),
            matched_by: (c.feature_matches_json ?? []) as string[],
            selected_by_user: c.selected_by_user,
          }))}
          searchQueries={run.search_queries ?? []}
        />
      )}

      {(detected.barcodes?.length || detected.texts?.length) && (
        <section className="mt-6 rounded-xl bg-white/60 p-4 text-sm">
          <h2 className="text-xs font-semibold opacity-60">写真から検出した情報</h2>
          {detected.barcodes?.map((b) => (
            <p key={b} className="mt-1 font-mono text-xs">
              コード: {b}
            </p>
          ))}
          {detected.texts?.slice(0, 5).map((t) => (
            <p key={t} className="mt-1 text-xs opacity-70">
              文字: {t}
            </p>
          ))}
        </section>
      )}

      <footer className="mt-auto pt-10 text-center text-[11px] leading-relaxed opacity-40">
        {FREE_SEARCH_SCOPE_NOTICE}
      </footer>
    </main>
  );
}
