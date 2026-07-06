import {
  FREE_SEARCH_SCOPE_NOTICE,
  type FreeSearchResponse,
  type IdentifyRoute,
} from '@kanteishi/shared';

/**
 * AG-01 Fast Resolver (機能設計書 §9.1 / §6.1)
 * 外部生成AIより先に実行する決定的照合(P2 Deterministic First)。
 * FR-02: JAN完全一致時は外部生成AIを呼ばずに結果を返す。
 *
 * DBアクセスは CatalogLookup として注入(純粋ロジックを単体テスト可能に保つ)。
 */

export interface CatalogMatch {
  catalogItemId: string;
  displayName: string;
  categoryCode: string | null;
  matchedBy: 'jan' | 'identifier' | 'ocr_label' | 'image_similarity' | 'cache';
  confidence: number;
}

export interface CatalogLookup {
  /** JAN/EAN/UPC 完全一致 */
  byBarcode(codes: string[]): Promise<CatalogMatch[]>;
  /** 型番・シリアル形式の完全一致(OCRテキストから抽出したもの) */
  byIdentifier(values: string[]): Promise<CatalogMatch[]>;
  /** 過去の確定結果キャッシュ(sha256/phash) */
  byImageHash(hashes: string[]): Promise<CatalogMatch[]>;
}

export interface FastResolverInput {
  artifactId: string;
  barcodes: string[];
  ocrTexts: string[];
  imageHashes: string[];
}

/** OCRテキストから型番らしきトークンを抽出(英数4文字以上・記号混在許容) */
export function extractIdentifierTokens(texts: string[]): string[] {
  const tokens = new Set<string>();
  for (const text of texts) {
    for (const raw of text.split(/[\s,、。/|]+/)) {
      const t = raw.trim().toUpperCase();
      if (/^[A-Z0-9][A-Z0-9-]{3,31}$/.test(t) && /\d/.test(t)) {
        tokens.add(t);
      }
    }
  }
  return [...tokens];
}

/** 候補名+検出テキストから公開検索用クエリを生成(§6.1-5) */
export function buildSearchQueries(params: {
  candidateNames: string[];
  ocrTexts: string[];
  categoryCode: string | null;
}): string[] {
  const queries: string[] = [];
  for (const name of params.candidateNames.slice(0, 2)) {
    queries.push(name);
    queries.push(`${name} 相場`);
  }
  if (queries.length === 0) {
    const salient = params.ocrTexts
      .flatMap((t) => t.split(/\s+/))
      .filter((w) => w.length >= 3)
      .slice(0, 4);
    if (salient.length > 0) queries.push(salient.join(' '));
  }
  return [...new Set(queries)].slice(0, 5);
}

export async function runFastResolver(
  input: FastResolverInput,
  lookup: CatalogLookup,
): Promise<FreeSearchResponse> {
  let route: IdentifyRoute = 'unresolved';
  let matches: CatalogMatch[] = [];

  // 1. JAN/バーコード完全一致 — 最速・低原価・説明可能(§9.4)
  if (input.barcodes.length > 0) {
    matches = await lookup.byBarcode(input.barcodes);
    if (matches.length > 0) route = 'barcode_exact_match';
  }

  // 2. 型番・シリアル形式の完全一致
  if (matches.length === 0) {
    const tokens = extractIdentifierTokens(input.ocrTexts);
    if (tokens.length > 0) {
      matches = await lookup.byIdentifier(tokens);
      if (matches.length > 0) route = 'identifier_exact_match';
    }
  }

  // 3. 過去の確定結果キャッシュ(同一画像)
  if (matches.length === 0 && input.imageHashes.length > 0) {
    matches = await lookup.byImageHash(input.imageHashes);
    if (matches.length > 0) route = 'cache_hit';
  }

  // 4. 未解決: カテゴリと検索語だけ返す(§5.3「不明」状態)。
  //    画像近傍検索・低コスト分類モデルへのフォールバックは v0.2 で追加。
  if (matches.length === 0 && input.ocrTexts.length > 0) {
    route = 'ocr_candidates';
  }

  const ranked = [...matches].sort((a, b) => b.confidence - a.confidence).slice(0, 5);

  return {
    artifact_id: input.artifactId,
    route,
    candidates: ranked.map((m) => ({
      catalog_item_id: m.catalogItemId,
      display_name: m.displayName,
      confidence: m.confidence,
      matched_by: [m.matchedBy === 'identifier' ? 'identifier' : m.matchedBy],
    })),
    detected: {
      texts: input.ocrTexts,
      barcodes: input.barcodes,
    },
    search_queries: buildSearchQueries({
      candidateNames: ranked.map((m) => m.displayName),
      ocrTexts: input.ocrTexts,
      categoryCode: ranked[0]?.categoryCode ?? null,
    }),
    scope_notice: FREE_SEARCH_SCOPE_NOTICE,
  };
}
