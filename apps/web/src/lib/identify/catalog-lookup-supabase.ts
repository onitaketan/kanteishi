import type { SupabaseClient } from '@supabase/supabase-js';
import type { CatalogLookup, CatalogMatch } from './fast-resolver';

interface IdentifierRow {
  identifier_type: string;
  value: string;
  catalog_items: {
    id: string;
    canonical_name: string;
    categories: { code: string } | null;
  } | null;
}

function toMatch(row: IdentifierRow, matchedBy: CatalogMatch['matchedBy'], confidence: number): CatalogMatch | null {
  if (!row.catalog_items) return null;
  return {
    catalogItemId: row.catalog_items.id,
    displayName: row.catalog_items.canonical_name,
    categoryCode: row.catalog_items.categories?.code ?? null,
    matchedBy,
    confidence,
  };
}

const IDENTIFIER_SELECT = 'identifier_type, value, catalog_items (id, canonical_name, categories (code))';

/** catalog_identifiers への完全一致照合(AG-01のDB実装) */
export function supabaseCatalogLookup(db: SupabaseClient): CatalogLookup {
  return {
    async byBarcode(codes) {
      if (codes.length === 0) return [];
      const { data, error } = await db
        .from('catalog_identifiers')
        .select(IDENTIFIER_SELECT)
        .in('identifier_type', ['jan', 'ean', 'upc'])
        .in('value', codes);
      if (error) throw error;
      return ((data ?? []) as unknown as IdentifierRow[])
        .map((r) => toMatch(r, 'jan', 0.95))
        .filter((m): m is CatalogMatch => m !== null);
    },

    async byIdentifier(values) {
      if (values.length === 0) return [];
      const { data, error } = await db
        .from('catalog_identifiers')
        .select(IDENTIFIER_SELECT)
        .in('identifier_type', ['model_number', 'isbn'])
        .in('value', values);
      if (error) throw error;
      return ((data ?? []) as unknown as IdentifierRow[])
        .map((r) => toMatch(r, 'identifier', 0.85))
        .filter((m): m is CatalogMatch => m !== null);
    },

    async byImageHash(hashes) {
      if (hashes.length === 0) return [];
      // 過去の確定結果キャッシュ: 同一sha256の画像が確定済みartifactにあれば流用
      const { data, error } = await db
        .from('artifact_media')
        .select('sha256, artifacts!inner (canonical_candidate_id, catalog_items:canonical_candidate_id (id, canonical_name, categories (code)))')
        .in('sha256', hashes)
        .not('artifacts.canonical_candidate_id', 'is', null)
        .limit(5);
      if (error) throw error;
      const matches: CatalogMatch[] = [];
      for (const row of (data ?? []) as unknown as Array<{
        artifacts: { catalog_items: { id: string; canonical_name: string; categories: { code: string } | null } | null };
      }>) {
        const item = row.artifacts?.catalog_items;
        if (item) {
          matches.push({
            catalogItemId: item.id,
            displayName: item.canonical_name,
            categoryCode: item.categories?.code ?? null,
            matchedBy: 'cache',
            confidence: 0.9,
          });
        }
      }
      return matches;
    },
  };
}
