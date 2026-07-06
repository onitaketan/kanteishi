# 鑑定士(KANTEISHI) 開発計画書 v1.0

> 元資料: 「鑑定士 アプリ機能設計書 Ver.1.0」(2026-06-21) / 「鑑定士 事業計画書 Ver.1.0」に基づく実装計画。
> 設計書の中心命題 —— **無料は「写真から検索を始める便利な入口」、有料ポイントは価値額ではなく調査工数(追加検索・比較・真贋リスク検証・根拠収集)に消費** —— を全実装判断の基準とする。
> ※UIイメージ画像は設計書内の図1〜図6(画面遷移図・ワイヤーフレーム・ERD等)として受領済みと解釈。別ファイルがあれば追加共有をお願いします。

---

## 1. 推奨技術スタック

設計書§8.1は「Flutter + ネイティブML Kit + Python FastAPI + PostgreSQL + Redis + S3 + StoreKit/Play Billing」を推奨している。これは**7〜10人チーム(事業計画書§11)でストア配布まで行く場合の正解**だが、現在の開発体制(小規模+Claude Codeによる開発、既存のSupabase/Vercel運用実績)を踏まえ、**MVPは以下のB案で開始し、PMF検証後に設計書どおりのネイティブ化(A案)へ移行**することを推奨する。

### B案: PWAファースト(推奨・MVP)

| 層 | 採用技術 | 設計書との対応・理由 |
|---|---|---|
| クライアント | **Next.js 14 (App Router) + TypeScript + PWA** | 設計書のFlutterの代替。ストア審査・IAP手数料(15〜30%)なしで12週間のPMF検証が可能。relation-forgeと同構成で開発速度最大 |
| 端末内認識 | **zxing-wasm(JAN/バーコード) + ブラウザ内画質判定** | 設計書P2「Deterministic First」を維持。OCRのみ低コストのクラウドOCR(Google Vision ≒0.2円/件)にフォールバック(L0原価目標0.1〜2円内) |
| Core API | **Next.js Route Handlers(モジュラーモノリス)** | 設計書§8.2「MVPでマイクロサービス化しない」に準拠。/v1 API契約は設計書§12.1をそのまま実装し、将来FastAPIへ移設可能な形にする |
| 業務DB | **Supabase PostgreSQL + pgvector** | 設計書指定と同一(Postgres+vector)。RLS・RPC(原子的処理)・Realtimeを活用 |
| 画像 | **Supabase Storage(S3互換) + 署名URL** | 原画像/匿名化派生/サムネイルをバケット分離。設計書§11.1どおりDBにはキーとハッシュのみ |
| キャッシュ | Postgres(unlogged table)で開始、負荷でUpstash Redis追加 | 無料検索結果・照合キャッシュ・レート制御 |
| 非同期処理 | **research_jobs テーブル(キュー) + DB状態機械 + ワーカー**(Supabase Edge Function / Node worker) | 設計書§8.1「Queue + DB状態機械 + worker pool」どおり。進行イベントはSSE + Supabase Realtime |
| AIエージェント | **Claude API**(Vision・構造化出力・Web検索ツール) | 設計書§9.3のJSON Schema出力契約・§9.4モデルルーティング(小型↔高性能の使い分け)をClaudeのモデル階層で実装 |
| 課金 | **Stripe Checkout + Webhook**(Web決済) | PWA配布のためIAP義務の対象外。ネイティブ化時にStoreKit/Play Billing検証(§14)を追加 |
| 管理Web | Next.js 同一リポジトリ内 `/admin` | 設計書§15の管理画面群を段階実装 |
| 認証・防御 | Supabase Auth(Apple/Google/メール+ゲスト) + Turnstile + レート制限 | App Check相当の端末attestationはネイティブ化時に導入 |
| 監視 | Sentry + 構造化ログ + cost_events | 設計書§14.3原価管理・§17 SLO計測 |

**B案の意識的な妥協点**(§10リスクに再掲): ML Kit級の端末内OCR不可 / iOSカメラUXはネイティブ比で制約 / プッシュ通知はWeb Push(iOS 16.4+) / App Attest不可。いずれもPMF検証を妨げないと判断。**DB・API・エージェント契約は設計書準拠で作るため、A案移行時はクライアント差し替えで済む。**

## 2. リポジトリ構成

**新規リポジトリ `kanteishi`**(private)を推奨。既存2リポジトリとは事業・ライフサイクルが別。

```
kanteishi/
├── apps/web/                    # Next.js (ユーザーアプリ + 管理Web + /v1 API)
│   └── src/
│       ├── app/(app)/           # 探す/みんなの発見/マイミュージアム/マイページ (§5.1 下部ナビ4項目)
│       ├── app/admin/           # 管理画面(§15)
│       ├── app/api/v1/          # 設計書§12.1 のAPI契約
│       └── lib/
├── packages/shared/             # 型・JSON Schema(エージェント出力契約§9.3・イベント§12.3)
├── workers/research/            # 調査DAGワーカー(AG-02〜AG-14の実行系)
├── supabase/
│   ├── migrations/              # §11.2 スキーマ
│   └── functions/               # Edge Functions(ジョブ実行・Stripe webhook)
├── config/categories/           # カテゴリテンプレートYAML(§15.1: whisky.yaml, anime_poster.yaml)
├── docs/                        # 機能設計書・事業計画書・本計画書・ADR
├── evals/                       # ゴールデンセット・回帰評価(§18.3)
└── .github/workflows/           # CI: typecheck/lint/test/評価回帰
```

## 3. MVPで実装する画面一覧

設計書§5.2の画面IDを踏襲(リリース列=MVP/MVP-liteのみ抜粋)。

| ID | 画面 | Web実装ルート | 備考 |
|---|---|---|---|
| A-01/02/03/04 | スプラッシュ/オンボーディング/ログイン/権限 | `/welcome` `/login` | オンボーディングで「調査課金・中立性・免責」を明示(§1.3表現規則) |
| H-01 | ホーム | `/` | 撮影CTA・調査中カード・最近の発見 |
| C-01/02/03 | カメラ/撮影確認/対象セット | `/capture` | getUserMedia+ガイド枠、zxing-wasmでJAN、正面/裏/底面/刻印の写真束(1〜8枚 FR-01) |
| F-01/02 | 無料検索結果/候補比較 | `/artifacts/[id]` | 一致経路の明示(完全一致をAI推論と誤解させない §5.3)、候補確定/自分で検索/詳しく調査 |
| R-01/02 | 調査方法選択/見積り | `/artifacts/[id]/investigate` | AI推奨・段階・一括(§7.1)、見積り必須文言(§7.2)、残高不足→購入遷移 |
| R-03 | 追加質問 | 調査画面内 | カテゴリテンプレート駆動、期待情報利得順(P7) |
| R-04 | 調査進行 | `/investigations/[id]` | レーン別並列表示(画像比較/商品・版/市場/真贋)、SSE、離脱後復帰(FR-05) |
| R-05/06/07 | レポート/根拠・参照元/比較事例 | `/reports/[id]` | 項目別信頼度の分離表示(FR-08)、主張→根拠リンク(FR-07)、次の一手 |
| M-01/02 | マイミュージアム/対象詳細 | `/museum` | 発見ログ、再調査導線 |
| S-01/S-03 | みんなの発見/公開設定 | `/feed` | **MVP-lite**: 運営選定+最新のみ。公開は匿名化プレビュー+EXIF除去必須(FR-10) |
| W-01 | ポイント | `/wallet` | 残高・予約(reserved)・履歴・Stripe購入 |
| P-01 | マイページ | `/me` | 言語・通知・退会・データ出力 |
| SUP-01 | サポート/通報 | `/support` | FR-11(通報・ブロック・運営連絡先) |
| — | 管理画面(最小) | `/admin` | Dashboard / Catalog Manager / Category Studio / Source Registry / Pricing / Moderation / Billing照合(§15から MVP必須のみ) |

## 4. MVPで実装するAPI一覧

設計書§12.1をそのまま実装(パス・認可・冪等性要件とも準拠)。

| Method | Endpoint | 備考 |
|---|---|---|
| POST | `/v1/artifacts` | ゲスト可 |
| POST | `/v1/artifacts/{id}/media/upload-url` | 署名URL発行 |
| POST | `/v1/artifacts/{id}/identify` | 無料検索。**idempotency_key必須**。JAN完全一致は生成AI不呼出(FR-02) |
| GET | `/v1/artifacts/{id}/identification` | 候補・OCR・検索リンク |
| POST | `/v1/artifacts/{id}/candidate` | 候補確定/訂正 |
| POST | `/v1/investigations/quote` | レベル×モード別見積り(planned_work列挙・付録B形式) |
| POST | `/v1/investigations` | **ポイントRESERVE+DAG投入**(原子的RPC)。冪等 |
| GET | `/v1/investigations/{id}` | 状態復元の正本(クライアントタイマーを正本にしない §12.4) |
| GET | `/v1/investigations/{id}/events` | SSE(§12.3イベント: started/task.*/input.required/partial/completed/failed) |
| POST | `/v1/investigations/{id}/answers` | 質問回答→差分調査→レポートversion更新(FR-06) |
| POST | `/v1/investigations/{id}/cancel` | 開始前RELEASE/実行後可否判定 |
| GET | `/v1/reports/{id}` / `/v1/reports/{id}/evidence` | 付録C構造 |
| POST | `/v1/reports/{id}/issue` | 出典訂正・問題報告 |
| GET | `/v1/museum` | 発見ログ一覧 |
| POST | `/v1/posts` / GET `/v1/feed` / POST `/v1/posts/{id}/report` | MVP-lite公開系 |
| POST | `/v1/users/{id}/block` | UGC要件 |
| GET | `/v1/wallet` | 残高・予約・台帳 |
| POST | `/v1/billing/checkout` | **Stripe Checkoutセッション作成**(設計書の`/billing/verify`のWeb版。ネイティブ化時にStore検証を並設) |
| POST | `/v1/billing/webhook` | Stripe署名検証+冪等付与 |
| DELETE | `/v1/account` | 再認証必須 |

`/v1/posts/{id}/support-investigation`(共同調査)はV1.5(設計書どおり)。

## 5. DBテーブル設計

設計書§11.2の34テーブル構成・命名をそのまま採用。MVPでの実装区分のみ付す。

- **MVP必須(26)**: users, user_profiles, devices, user_consents / artifacts, artifact_media, media_annotations / categories, catalog_items, catalog_identifiers, catalog_media / identification_runs, item_candidates / investigations, research_plans, research_jobs, agent_runs, investigation_questions, question_answers / source_registry, evidence_items, claims, claim_evidence / comparables, valuation_estimates, rarity_conditions / reports / wallets, point_ledger, point_reservations / notifications, cost_events, audit_logs, feature_flags
- **MVP-lite(公開系3)**: posts, reactions, moderation_reports(+user_blocks)
- **V1.5以降**: comments, authenticity_assessments(L4)、store_purchases(ネイティブ課金時。MVPはStripe用に `web_purchases` を同構造で追加)

設計書§11.3の制約を必ず実装:
1. `point_ledger` は **append-only(UPDATE/DELETE禁止をDBロールで強制)**、残高=台帳集計とwalletsスナップショット照合
2. 決済トランザクションIDとAPI idempotency_key に UNIQUE制約(二重付与・二重消費ゼロ SLO)
3. `artifact_media` に sha256+phash(重複・転載検知)
4. `evidence_items` は canonical_url_hash+observed_at+content_hash で版管理(上書き禁止)
5. reports / valuation_estimates は version 保持(回答前後の差分追跡)

RLS: owner/supporter/adminのACL(§17.2)。管理者の個人画像閲覧はaudit_logs記録。

## 6. AIエージェント構成

設計書§9.1のAG-00〜AG-14を採用。MVP実装範囲とClaude APIへのマッピング:

| ID | エージェント | MVP | 実装 |
|---|---|---|---|
| AG-00 Intake/Quality | 画質・切抜き・EXIF除去・重複 | ✅ | 非AI: sharp+phash+EXIF strip(ブラウザ側一次判定併用) |
| AG-01 Fast Resolver | JAN/OCR/画像特徴→既知商品照合 | ✅ | 非AI: DB完全一致→pgvector近傍→キャッシュ。**外部AIより先に実行(P2)** |
| AG-02 Research Planner | DAG・予算・検索語・停止条件 | ✅ | Claude(高効率モデル)+カテゴリテンプレートYAML |
| AG-03 Visual Analyst | 形状・状態・印刷特徴 | ✅ | Claude Vision(複数写真) |
| AG-04 Mark/OCR Analyst | 刻印・銘・読みの代替案 | ✅ | クラウドOCR+Claude Vision(領域ごと並列) |
| AG-05 Catalog Specialist | 商品・版・年代候補 | ✅ | Claude+catalog DB照合 |
| AG-06 Condition/Rarity | 状態・欠損・希少条件チェック | ✅(L2) | Claudeカテゴリテンプレート駆動 |
| AG-07 Market Researcher | 比較事例・落札/出品・流動性 | ✅(L3) | Claude+Web検索ツール(source_registryで許諾ソースに限定)。国内外並列 |
| AG-08 Authenticity Analyst | 真贋支持/矛盾/未確認 | V1.5(L4) | 断定禁止プロンプト+§10.4の4区分出力 |
| AG-09 Provenance/Literature | 文献・来歴・反証 | V2(L5) | — |
| AG-10 Evidence Normalizer | 重複除去・出典品質・証拠ID | ✅ | ルール+Claude(同一URL/画像ハッシュ統合で二重課金防止) |
| AG-11 Contradiction Detector | 対立仮説・反証不足 | ✅(L2〜) | Claude(確証バイアス抑制) |
| AG-12 Confidence Calibrator | 項目別信頼度・保留条件 | ✅ | ルール+評価データ校正(§18.2 Calibration) |
| AG-13 Question Planner | 追加写真・質問の情報利得順位 | ✅ | Claude+テンプレート(期待改善÷利用者負担 P7) |
| AG-14 Report Composer | 構造化レポート・多言語要約 | ✅ | Claude構造化出力(付録C schema厳守) |

**実行規約**(設計書§9.2〜9.4準拠):
- 全出力はJSON Schema制約(claims / evidence_ids / counter_evidence_ids / confidence / cost)。根拠IDのない数値は表示不可(P5)
- レベル別ハードキャップ: 最大検索数・最大画像入力・最大トークン・最大実行時間・ソースTier。**見積り外消費は停止/ユーザー承認**
- モデルルーティング: JAN一致=DBのみ → 画像近傍=埋め込み+ルール → 候補競合=小型モデル(Haiku) → 複雑対象=高性能モデル(Sonnet/Opus)+検索
- `agent_runs` に input_hash+agent_type+model_version でキャッシュ(同一入力の再実行は無料/差額 §7.2)
- 1エージェント失敗で他の結果を失わない。必須タスク欠落時のみ partial/failed

## 7. 調査ポイント課金の実装方針

**価格体系**(事業計画書§4-5を仮置き採用、β実測で確定): L0=0P / L1=+20P / L2=+40P(累計60・直接55) / L3=+80P(累計140・直接120) / L4・L5は V1.5/V2。Free=毎日20件無料検索 / Plus 980円(月1,000P) / Pro 1,980円(月2,500P)。MVPはポイント都度購入のみ、サブスクはβ後。

**台帳イベント**(設計書§14.2そのまま):
```
見積り承認     → RESERVE  (available→reserved。point_reservations作成、expires_at付き)
開始前取消     → RELEASE  (全額戻す)
レポート正常生成 → COMMIT   (確定消費。investigation.completed と同一トランザクション)
システム障害    → REFUND   (自動返却。お詫びPは別イベント)
低価値/偽物リスク→ COMMIT   (調査完了のため返却しない — §7.2文言で事前明示)
partial       → MVPは全-or-無(欠落明示)。按分はしない
```

**実装ルール**:
1. RESERVE/COMMIT/REFUND は全て **Postgres RPC 1トランザクション**(残高検証+台帳追記+wallets更新+状態遷移)、idempotency_key必須
2. purchased_balance と promo_balance を分離(消費はpromo優先)。**購入ポイントは失効させない**(将来のiOS移行要件[R7]とクレーム回避)。プロモは初期は期限なし(事業計画書推奨)
3. Stripe: Checkout(JPY・ポイントパック) → webhook `checkout.session.completed` → 台帳付与(session_id UNIQUE で冪等)。特商法・資金決済法表示ページをMVPに含める。**未使用残高が増えた場合の前払式支払手段該当性は法務確認事項**(§10)
4. 見積り(quote)は有効期限付きで保持(残高不足→購入→戻っても見積り有効 §5.3)
5. `cost_events` にagent_run毎の原価(トークン・検索API・OCR)をmicro単位記録 → 管理DashboardでカテゴリxレベルxモデルのGross Margin可視化(§14.3)。**原価率目標: 調査売上の20%以下**(事業計画書KPI)

## 8. 12週間の開発タスク分解

設計書§19.2をB案スタック・小規模体制向けに具体化。**MVPカテゴリは設計書§20の推奨どおり「ウイスキー+アニメポスター」の2本で縦切り**(トレカはβ直前に追加検討)。

| 週 | テーマ | 完了条件(Doneの定義) |
|---|---|---|
| 1-2 | 設計固定・基盤 | リポジトリ/CI/Supabase/Vercel、スキーマv1全テーブル+RLS+台帳RPC、API契約(OpenAPI)、エージェントJSON Schema、カテゴリYAML 2本、評価セット骨格(各カテゴリ30件) |
| 3-4 | 無料検索 縦切り | カメラ→画質判定→JAN(zxing)→OCR→catalog照合→候補・検索リンク表示。管理画面でcatalog登録。**FR-01/02達成、JAN一致p95 3秒**(§17.1) |
| 5-6 | 詳細調査 L1 | 見積り(3モード)→RESERVE→Planner→Visual/Mark/Catalog並列→質問(R-03)→根拠付きレポートv1→COMMIT。**FR-03/04/05/06/07を通す** |
| 7-8 | L2/L3+課金 | Condition/Rarity・Market Researcher(許諾ソース)、比較事例・価値レンジ(§10.3の正規化・外れ値・根拠不足判定)、Stripe購入・REFUND自動化、cost_events計測。**FR-08/09、二重処理0件** |
| 9-10 | 保存・公開lite | マイミュージアム、任意公開(EXIF除去・匿名化プレビュー)、フィード、通報/ブロック、Web Push。**FR-10/11** |
| 11 | 品質・法務・負荷 | 評価セット回帰(§18.3)、Calibration確認、免責文言・規約・特商法、レート制限・不正対策、SLO計測、管理画面残り(FR-12) |
| 12 | クローズドβ | feature flagで限定公開(100〜300名目標は事業計画書§14)、KPI計測(初回撮影率60%/詳細調査開始率8-15%/調査満足度4.2)、原価実測→ポイント単価確定へ |

**Go/No-Goゲート**は設計書§19.3の5ゲートをそのまま採用(Gate1: 無料検索が検索より速い70%、Gate2: 根拠紐付け100%+台帳二重処理0、Gate3: 低価値でも納得過半数、Gate4: 限界原価線形制御、Gate5: UGC/プライバシー/決済要件)。

## 9. 最初の1週間で着手するIssue一覧

| # | Issue | 成果物 |
|---|---|---|
| 1 | リポジトリ`kanteishi`初期化 | Next.js14+TS+Tailwind+monorepo(pnpm)、CI(typecheck/lint/vitest)、Vercel接続 |
| 2 | Supabase devプロジェクト+マイグレーション基盤 | supabase CLI、環境変数管理、Storage 3バケット(original/derived/thumb) |
| 3 | スキーマv1: identity+artifact+catalogドメイン | §5のテーブル+RLS+インデックス(sha256/phash/vector) |
| 4 | スキーマv1: billing ドメイン+台帳RPC | wallets/point_ledger/point_reservations、reserve/release/commit/refund RPC+**プロパティテスト(並行実行で残高不変条件)** |
| 5 | エージェント出力契約パッケージ | §9.3 JSON Schema(claims/evidence/cost)+zod型+バリデータ(重要主張の根拠紐付け検証=report validator雛形) |
| 6 | 認証+ゲストフロー | Supabase Auth(Google/Apple/メール)+ゲスト(端末内一時保存→登録時引継ぎ) |
| 7 | 画像アップロード縦切り | upload-url API→ブラウザ圧縮→EXIF除去→sha256/phash→artifact_media登録 |
| 8 | AG-01 Fast Resolver v0 | zxing-wasm JAN読取→catalog_identifiers完全一致→候補返却(付録A形式)。テスト用catalog 50件投入(ウイスキー) |
| 9 | カテゴリテンプレート2本 | whisky.yaml / anime_poster.yaml(§15.1形式: required_views/rarity_conditions/sources/免責文言) |
| 10 | docs整備+ADR-001 | 設計書・事業計画書・本計画書をdocs/へ、スタック決定(B案)の記録 |

## 10. 実装上のリスクと未確定事項

**要決定(着手前)**
1. **技術スタックA案/B案** — 本計画はB案(PWA)前提。設計書どおりFlutterネイティブで行く場合、体制・期間・ストア審査(UGC/酒類の年齢区分§20.2)の計画が変わる ← **最重要の確認事項**
2. リポジトリ: 新規`kanteishi`作成でよいか(GitHubに新規private repoを作成し、このセッションに追加する)
3. MVPカテゴリ: ウイスキー+アニメポスター(設計書推奨)で確定か、事業計画書の「3カテゴリ」(+トレカ)か
4. アプリ名・商標調査(設計書§20.2「着手時」期限のもの)

**未確定(設計書§20.2の期限管理を引き継ぐ)**
- ポイント単価・パック(β原価実測後) / 無料回数制限(L0原価とBot対策) / **L3市場ソースの許諾**(開発5週目期限。ヤフオク・eBay等はスクレイピング前提にしない§17.2 — 公式API/許諾DBの調査が最優先の外部依存) / 真贋公開範囲(V1.5前) / 年齢区分(酒類画像、申請前)

**技術リスク**
- **市場データソース**: L3の価値はソース品質に直結。許諾取得できない場合「検索リンク提示+ユーザー確認」に縮退する設計を先に用意(§17.3の縮退原則)
- **B案の端末内認識ギャップ**: iOS SafariのBarcodeDetector非対応→zxing-wasmで代替(実機検証をW3に)。日本語OCRはクラウド依存(原価は0.2円/件程度でL0目標内)
- **JAN→商品DB**: ウイスキーのJANマスタは公開網羅DBがない。初期はcatalog手動整備(管理画面)+確定結果キャッシュで自己増殖させる(設計書「利用量が増えるほど無料検索は賢く安くなる」構造)
- **エージェント原価暴走**: レベル別ハードキャップ+cost_eventsアラート+Model Router kill switch(§15)をW7までに必ず入れる
- **長時間ジョブ**: L3一括はワーカーで数分想定。Edge Function実行制限を超える場合は常駐workerへ(workers/research分離済み構成で吸収)

**法務リスク**(事業計画書§12と同期)
- 誤鑑定の誤解: §1.3の表現規則(断定禁止・分離表示・免責)をUIコンポーネントレベルで強制(自由文で価格断定を出せない設計)
- 資金決済法(前払式支払手段)・特商法・景表法・古物営業法周辺: β前に専門家確認。購入ポイント失効なし+残高規模監視で初期リスクを抑制
- UGC(通報・ブロック・運営連絡先・迅速対応)はMVP-lite公開機能と同時リリースが必須条件

---

## 承認をお願いしたい事項(この確認後にコード実装へ)

1. 技術スタック **B案(PWAファースト)** で開始してよいか
2. 新規リポジトリ **`kanteishi`** の作成
3. MVPカテゴリ **ウイスキー+アニメポスター** で確定してよいか
