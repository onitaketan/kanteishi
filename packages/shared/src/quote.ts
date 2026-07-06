import { LEVEL_POINTS, type ResearchLevel, type ResearchMode } from './domain';

/**
 * 見積りポイント計算 — §7 の段階/直接の関係を実装。
 * - 段階調査: 現在レベルから+1レベルの incremental
 * - 一括/直接: L0(または現在レベル)から target まで direct 価格(計画・証拠正規化・
 *   重複検索を1回にまとめるため累計より割安 §14.3)
 */
export function quotePoints(params: {
  currentLevel: ResearchLevel;
  targetLevel: Exclude<ResearchLevel, 0>;
  mode: ResearchMode;
}): number {
  const { currentLevel, targetLevel, mode } = params;
  if (targetLevel <= currentLevel) {
    throw new Error(`targetLevel (${targetLevel}) must exceed currentLevel (${currentLevel})`);
  }

  if (mode === 'stepwise') {
    if (targetLevel !== currentLevel + 1) {
      throw new Error('stepwise mode advances exactly one level at a time');
    }
    return LEVEL_POINTS[targetLevel].incremental;
  }

  // bulk / ai_recommended: 直接価格。既に消費済みの累計分は差し引く。
  const targetDirect = LEVEL_POINTS[targetLevel].direct;
  const alreadyPaid = currentLevel === 0 ? 0 : LEVEL_POINTS[currentLevel as Exclude<ResearchLevel, 0>].cumulative;
  return Math.max(targetDirect - alreadyPaid, 0);
}
