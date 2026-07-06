/**
 * ドメイン定数 — 機能設計書 Ver.1.0 §7(調査レベル・ポイント設計)準拠。
 * ポイント単価はβ実測まで仮置き(§7冒頭の注記)。管理画面/feature flagで
 * 上書きできるよう、ここの値はデフォルトとしてのみ扱う。
 */

export const RESEARCH_LEVELS = [0, 1, 2, 3, 4, 5] as const;
export type ResearchLevel = (typeof RESEARCH_LEVELS)[number];

export const MVP_MAX_LEVEL: ResearchLevel = 3; // L4=V1.5, L5=V2

export type ResearchMode = 'ai_recommended' | 'stepwise' | 'bulk';

/** §7 レベル別ポイント: 段階追加 / L0から直接 */
export const LEVEL_POINTS: Record<
  Exclude<ResearchLevel, 0>,
  { incremental: number; cumulative: number; direct: number }
> = {
  1: { incremental: 20, cumulative: 20, direct: 20 },
  2: { incremental: 40, cumulative: 60, direct: 55 },
  3: { incremental: 80, cumulative: 140, direct: 120 },
  4: { incremental: 160, cumulative: 300, direct: 250 },
  5: { incremental: 300, cumulative: 600, direct: 480 },
};

export type InvestigationStatus =
  | 'quoted'
  | 'reserved'
  | 'queued'
  | 'running'
  | 'needs_input'
  | 'partial'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type LedgerEventType = 'PURCHASE' | 'PROMO' | 'RESERVE' | 'RELEASE' | 'COMMIT' | 'REFUND' | 'ADJUST';

/** §10.2 ソース品質 Tier */
export type SourceTier = 'S' | 'A' | 'B' | 'C' | 'D';

/** §10.4 真贋リスク表示区分 */
export type AuthenticityStatus = 'consistent' | 'contradiction' | 'unconfirmed' | 'undeterminable';

/** 調査レーン(進行画面のグルーピング §9.2) */
export type ResearchLane = 'image' | 'item_edition' | 'condition' | 'market' | 'authenticity' | 'provenance' | 'evidence';

export const AGENT_TYPES = [
  'AG00_intake_quality',
  'AG01_fast_resolver',
  'AG02_research_planner',
  'AG03_visual_analyst',
  'AG04_mark_ocr_analyst',
  'AG05_catalog_specialist',
  'AG06_condition_rarity',
  'AG07_market_researcher',
  'AG08_authenticity_analyst',
  'AG09_provenance_literature',
  'AG10_evidence_normalizer',
  'AG11_contradiction_detector',
  'AG12_confidence_calibrator',
  'AG13_question_planner',
  'AG14_report_composer',
] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

/** レベル別ハードキャップ(§9.2)。見積り外消費の禁止に使う。 */
export interface LevelBudget {
  maxSearchCalls: number;
  maxImageInputs: number;
  maxModelUnits: number;
  maxDurationSec: number;
  allowedSourceTiers: SourceTier[];
}

export const DEFAULT_LEVEL_BUDGETS: Record<Exclude<ResearchLevel, 0>, LevelBudget> = {
  1: { maxSearchCalls: 2, maxImageInputs: 8, maxModelUnits: 5, maxDurationSec: 90, allowedSourceTiers: ['S', 'A', 'B'] },
  2: { maxSearchCalls: 6, maxImageInputs: 12, maxModelUnits: 12, maxDurationSec: 180, allowedSourceTiers: ['S', 'A', 'B'] },
  3: { maxSearchCalls: 16, maxImageInputs: 12, maxModelUnits: 25, maxDurationSec: 420, allowedSourceTiers: ['S', 'A', 'B', 'C'] },
  4: { maxSearchCalls: 24, maxImageInputs: 20, maxModelUnits: 45, maxDurationSec: 600, allowedSourceTiers: ['S', 'A', 'B', 'C'] },
  5: { maxSearchCalls: 48, maxImageInputs: 24, maxModelUnits: 90, maxDurationSec: 1200, allowedSourceTiers: ['S', 'A', 'B', 'C'] },
};

/** §7.2 見積り画面の必須文言(表現を変えるときは法務レビューを通す) */
export const BILLING_NOTICE =
  'このポイントは商品の価格を上げたり、高額結果を保証するものではありません。表示された追加検索・比較・根拠整理を実行するために使われます。結果が低価格または価値不明でも、調査が正常に完了した場合は消費されます。';

/** 付録A scope_notice */
export const FREE_SEARCH_SCOPE_NOTICE =
  '無料結果は公開検索の入口であり、相場・真贋・希少性の統合判断ではありません';
