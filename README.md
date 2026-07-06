# 鑑定士 (KANTEISHI)

写真検索から始まるAI宝探しアプリ。

- **無料**は「写真から検索を始める便利な入口」(OCR・JAN・候補提示・検索リンク)
- **有料ポイント**は物の価値額ではなく、**調査工数**(追加検索・比較・真贋リスク検証・根拠収集)に対して消費する
- 売買・仲介・決済・ユーザー間DMはサービス対象外。価値発見と根拠付き調査に特化する

設計の正本は `docs/` の機能設計書・事業計画書・開発計画書を参照。

## 構成

```
apps/web/            Next.js 14 (PWA) — ユーザーアプリ + 管理Web + /api/v1
packages/shared/     エージェント出力契約(JSON Schema/zod)・API型・ドメイン定数
workers/research/    調査DAGワーカー(AG-02〜AG-14 実行系)
supabase/migrations/ DBスキーマ(設計書§11.2準拠)
config/categories/   カテゴリテンプレート(設計書§15.1形式)
docs/                設計書・事業計画書・開発計画書・ADR
evals/               ゴールデンセット・回帰評価(§18.3)
```

## 開発

```bash
pnpm install
pnpm dev          # apps/web を起動
pnpm typecheck
pnpm test
```

## 設計原則(抜粋)

- **P2 Deterministic First**: 既知商品はDB照合・キャッシュで解決し、生成AIを呼ばない
- **P5 Evidence First**: 重要な主張は必ず根拠IDと関連付ける。根拠のない数値を表示しない
- **P6 項目別不確実性**: 同定・年代・版・状態・価値・真贋を別々に評価(単一の総合信頼度を出さない)
- 台帳(point_ledger)は append-only。RESERVE → COMMIT/RELEASE/REFUND を原子的RPCで処理
