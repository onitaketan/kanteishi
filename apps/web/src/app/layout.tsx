import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '鑑定士 KANTEISHI',
  description: '写真から始まる宝探し。無料で検索の入口を、ポイントで調査の深度を。',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#171512',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body className="min-h-dvh bg-parchment text-ink antialiased">{children}</body>
    </html>
  );
}
