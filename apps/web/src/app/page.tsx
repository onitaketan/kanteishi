import Link from 'next/link';

/**
 * H-01 ホーム(骨格) — 撮影CTA・最近の発見・調査中カードはW3で実装
 */
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <header className="mb-10">
        <h1 className="text-2xl font-bold tracking-wide">鑑定士</h1>
        <p className="mt-1 text-sm opacity-70">写真から始まる宝探し</p>
      </header>

      <Link
        href="/capture"
        className="flex h-40 flex-col items-center justify-center rounded-2xl bg-ink text-parchment shadow-lg transition active:scale-95"
      >
        <span className="text-4xl">📷</span>
        <span className="mt-2 text-lg font-semibold">撮って調べる</span>
        <span className="mt-1 text-xs opacity-70">JAN・文字・写真から候補を探します</span>
      </Link>

      <section className="mt-10">
        <h2 className="text-sm font-semibold opacity-60">最近の発見</h2>
        <p className="mt-4 text-sm opacity-50">まだ発見がありません。最初の一枚を撮ってみましょう。</p>
      </section>

      <footer className="mt-auto pt-10 text-center text-[11px] leading-relaxed opacity-40">
        無料結果は公開検索の入口であり、相場・真贋・希少性の統合判断ではありません
      </footer>
    </main>
  );
}
