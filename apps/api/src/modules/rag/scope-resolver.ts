import { stripVietnameseDiacritics } from "../../lib/text-normalization";

export interface LegalCollectionEntry {
  id: string;
  name: string;
  documentCount: number;
}

const SCOPE_STOP_WORDS = new Set([
  "phap", "luat", "bo", "va", "viet", "nam", "ve", "cua", "cac", "trong", "linh", "vuc",
]);

function extractScopeTokens(value: string): string[] {
  return stripVietnameseDiacritics(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !SCOPE_STOP_WORDS.has(token));
}

/**
 * Ánh xạ tên lĩnh vực trên UI (scope) sang danh sách collection_id trong DB.
 * Trả về undefined nếu là phạm vi toàn bộ ("Pháp luật Việt Nam") hoặc chưa có dữ liệu collection.
 */
export function matchCollectionIdsForScope(
  scope: string | undefined,
  collections: LegalCollectionEntry[]
): string[] | undefined {
  if (!scope?.trim()) return undefined;

  const normScope = stripVietnameseDiacritics(scope);
  if (
    normScope === "phap luat viet nam" ||
    normScope === "vn-law" ||
    normScope === "tat ca" ||
    normScope === "all"
  ) {
    return undefined;
  }

  const activeCollections = collections.filter((c) => c.id !== "vn-law" && c.documentCount > 0);
  if (activeCollections.length === 0) return undefined;

  const exactMatch = activeCollections.find(
    (c) => stripVietnameseDiacritics(c.id) === normScope || stripVietnameseDiacritics(c.name) === normScope
  );
  if (exactMatch) return [exactMatch.id];

  const scopeTokens = new Set(extractScopeTokens(scope));
  if (scopeTokens.size === 0) return undefined;

  const scored = activeCollections
    .map((collection) => {
      const colTokens = extractScopeTokens(collection.name);
      const overlap = colTokens.filter((token) => scopeTokens.has(token)).length;
      return { id: collection.id, overlap };
    })
    .filter((item) => item.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap);

  if (scored.length === 0) return undefined;
  const topOverlap = scored[0].overlap;
  return scored.filter((item) => item.overlap === topOverlap).map((item) => item.id);
}

