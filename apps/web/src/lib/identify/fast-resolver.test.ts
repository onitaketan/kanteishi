import { describe, expect, it, vi } from 'vitest';
import {
  buildSearchQueries,
  extractIdentifierTokens,
  runFastResolver,
  type CatalogLookup,
  type CatalogMatch,
} from './fast-resolver';

const yamazaki: CatalogMatch = {
  catalogItemId: 'cat_456',
  displayName: '山崎 18年 700ml',
  categoryCode: 'whisky',
  matchedBy: 'jan',
  confidence: 0.92,
};

function lookupWith(overrides: Partial<CatalogLookup> = {}): CatalogLookup {
  return {
    byBarcode: vi.fn(async () => []),
    byIdentifier: vi.fn(async () => []),
    byImageHash: vi.fn(async () => []),
    ...overrides,
  };
}

describe('runFastResolver (AG-01 / FR-02)', () => {
  it('JAN完全一致: barcode_exact_match で候補を返し、他の照合を呼ばない', async () => {
    const lookup = lookupWith({ byBarcode: vi.fn(async () => [yamazaki]) });
    const res = await runFastResolver(
      { artifactId: 'art_1', barcodes: ['4901777000000'], ocrTexts: ['SUNTORY'], imageHashes: [] },
      lookup,
    );
    expect(res.route).toBe('barcode_exact_match');
    expect(res.candidates[0]?.catalog_item_id).toBe('cat_456');
    expect(res.candidates[0]?.matched_by).toEqual(['jan']);
    expect(lookup.byIdentifier).not.toHaveBeenCalled();
    expect(lookup.byImageHash).not.toHaveBeenCalled();
  });

  it('JAN不一致→型番一致: identifier_exact_match', async () => {
    const lookup = lookupWith({
      byIdentifier: vi.fn(async () => [{ ...yamazaki, matchedBy: 'identifier' as const, confidence: 0.8 }]),
    });
    const res = await runFastResolver(
      { artifactId: 'art_2', barcodes: [], ocrTexts: ['Ref. SBGA211 Grand Seiko'], imageHashes: [] },
      lookup,
    );
    expect(res.route).toBe('identifier_exact_match');
    expect(res.candidates).toHaveLength(1);
  });

  it('全て不一致: unresolved/ocr_candidates で検索語のみ返す(§5.3 不明状態)', async () => {
    const res = await runFastResolver(
      { artifactId: 'art_3', barcodes: [], ocrTexts: ['NIPPON KOGAKU TOKYO'], imageHashes: [] },
      lookupWith(),
    );
    expect(res.route).toBe('ocr_candidates');
    expect(res.candidates).toHaveLength(0);
    expect(res.search_queries.length).toBeGreaterThan(0);
    expect(res.scope_notice).toContain('無料結果');
  });

  it('候補はconfidence降順・最大5件', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      ...yamazaki,
      catalogItemId: `cat_${i}`,
      confidence: 0.5 + i * 0.05,
    }));
    const res = await runFastResolver(
      { artifactId: 'art_4', barcodes: ['x'], ocrTexts: [], imageHashes: [] },
      lookupWith({ byBarcode: vi.fn(async () => many) }),
    );
    expect(res.candidates).toHaveLength(5);
    expect(res.candidates[0]?.catalog_item_id).toBe('cat_7');
  });
});

describe('extractIdentifierTokens', () => {
  it('型番らしきトークンを抽出(数字を含む英数4+)', () => {
    expect(extractIdentifierTokens(['Ref. SBGA211 Grand Seiko', 'F-1 GPZ900R'])).toEqual(
      expect.arrayContaining(['SBGA211', 'GPZ900R']),
    );
  });
  it('数字を含まない単語・短すぎるものは除外', () => {
    expect(extractIdentifierTokens(['SUNTORY WHISKY AGED'])).toEqual([]);
  });
});

describe('buildSearchQueries', () => {
  it('候補名から相場クエリを生成', () => {
    const q = buildSearchQueries({ candidateNames: ['山崎 18年 700ml'], ocrTexts: [], categoryCode: 'whisky' });
    expect(q).toContain('山崎 18年 700ml');
    expect(q).toContain('山崎 18年 700ml 相場');
  });
  it('候補ゼロならOCR顕著語で1クエリ', () => {
    const q = buildSearchQueries({ candidateNames: [], ocrTexts: ['NIPPON KOGAKU TOKYO 5cm'], categoryCode: null });
    expect(q.length).toBe(1);
  });
});
