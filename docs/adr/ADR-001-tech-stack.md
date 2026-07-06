# ADR-001: MVP技術スタック — PWAファースト(B案)

- 日付: 2026-07-06
- 状態: 承認済み(オーナー確認)

## 背景

機能設計書§8.1は Flutter + ネイティブML Kit + Python FastAPI + StoreKit/Play Billing を推奨している。
これは複数人チームでストア配布まで行く場合の構成であり、現体制(小規模+AI支援開発、
Supabase/Vercelの運用実績)とPMF検証最優先の方針に対して初期コストが大きい。

## 決定

MVP(12週間)は以下で構築する:

- クライアント: Next.js 14 PWA(TypeScript / Tailwind)
- バーコード: zxing-wasm(ブラウザ内 = P2 Deterministic First を維持)
- DB/認証/ストレージ: Supabase(PostgreSQL + pgvector / Auth / Storage)
- API: Next.js Route Handlers(モジュラーモノリス、/v1 契約は設計書§12.1)
- 非同期: research_jobs テーブル + DB状態機械 + ワーカー
- AI: Claude API(Vision・構造化出力・Web検索)
- 課金: Stripe Checkout(Web決済 = IAP対象外、手数料回避)

## 理由

1. ストア審査(UGC・酒類画像・ポイント課金)なしでクローズドβまで到達できる
2. IAP手数料15〜30%をPMF検証段階で払わない
3. 資産となるDB設計・API契約・エージェント契約は設計書準拠のため、
   ネイティブ化(A案)への移行はクライアント差し替えで済む

## 影響・トレードオフ

- 端末内OCR(ML Kit級)が使えない → クラウドOCR(≒0.2円/件、L0原価目標内)
- iOS SafariはBarcodeDetector非対応 → zxing-wasmで代替(W3で実機検証)
- App Attest / Play Integrity不可 → Turnstile+レート制限で代替、ネイティブ化時に導入
- Web Push はiOS 16.4+のホーム画面追加時のみ

## 再検討トリガー

- クローズドβでGo判定(Gate1〜5)が出て正式ローンチへ進むとき
- カメラUX起因の離脱がKPI(初回撮影率60%)を明確に阻害するとき
