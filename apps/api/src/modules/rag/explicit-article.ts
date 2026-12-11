import { stripVietnameseDiacritics } from "../../lib/text-normalization";

export interface DocumentCatalogEntry {
  id: string;
  title: string;
  codeNumber: string;
}

export interface ExplicitArticleQuery {
  articleNumber: number;
  clauseNumber?: string;
  matchedDocumentIds?: string[];
  documentHint?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:$|[^a-z0-9])`, "i");
  return pattern.test(haystack);
}

function extractCoreTitle(normalizedTitle: string): string {
  return normalizedTitle
    .replace(/\bso\s+\d+(?:\/\d+)*\/[a-z0-9-]+\b/g, "")
    .replace(/\bnam\s+\d{4}\b/g, "")
    .replace(/\b\d{4}\b$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+viet nam$/g, "")
    .trim();
}

function buildAcronym(phrase: string): string {
  return phrase
    .split(/\s+/)
    .filter((word) => word.length > 0 && /^[a-z]/.test(word))
    .map((word) => word[0])
    .join("");
}

function extractFallbackDocumentHint(normalizedQuery: string): string | undefined {
  const docMatch = /(?:^|[^a-z0-9])((?:bo\s+luat|luat|nghi\s+dinh|thong\s+tu|nghi\s+quyet|phap\s+lenh)\s+[a-z0-9\s/-]{2,60}?)(?=\s+(?:nam\s+\d{4}|so\s+\d|quy\s+dinh|noi\s+gi|la\s+gi|nhu\s+the\s+nao|the\s+nao|co\s+|thi\s+|va\s+dieu|dieu\s+\d)|[?,.;!]|$)/i.exec(
    normalizedQuery
  );
  if (!docMatch) return undefined;
  const candidate = docMatch[1].trim();
  return candidate.length >= 6 ? candidate : undefined;
}

/**
 * Đối chiếu động các văn bản trong danh mục DB xuất hiện trong văn bản đầu vào.
 */
export function matchDocumentsInText(
  text: string,
  catalog: DocumentCatalogEntry[]
): DocumentCatalogEntry[] {
  if (catalog.length === 0) return [];

  const asciiQuery = stripVietnameseDiacritics(text);
  const yearMatches = Array.from(asciiQuery.matchAll(/\b(19\d{2}|20\d{2})\b/g)).map((m) => m[1]);

  const scored = catalog
    .map((doc) => {
      const normCode = stripVietnameseDiacritics(doc.codeNumber);
      const normTitle = stripVietnameseDiacritics(doc.title);
      const coreTitle = extractCoreTitle(normTitle);
      const subjectTitle = coreTitle
        .replace(/^(?:bo\s+luat|luat|nghi\s+dinh|thong\s+tu|nghi\s+quyet|phap\s+lenh)\s+/, "")
        .trim();
      const acronym = buildAcronym(coreTitle);
      const idPrefix = stripVietnameseDiacritics(doc.id).replace(/-\d{4}$/, "");

      let score = 0;
      if (normCode && containsWholePhrase(asciiQuery, normCode)) {
        score = 1000 + normCode.length;
      } else if (coreTitle.length >= 6 && containsWholePhrase(asciiQuery, coreTitle)) {
        score = 500 + coreTitle.length;
      } else if (subjectTitle.length >= 4 && containsWholePhrase(asciiQuery, subjectTitle)) {
        score = 200 + subjectTitle.length;
      } else if (acronym.length >= 3 && containsWholePhrase(asciiQuery, acronym)) {
        score = 100 + acronym.length;
      } else if (idPrefix.length >= 3 && containsWholePhrase(asciiQuery, idPrefix)) {
        score = 100 + idPrefix.length;
      }

      if (score > 0 && yearMatches.length > 0) {
        const docText = `${stripVietnameseDiacritics(doc.id)} ${normTitle} ${normCode}`;
        if (yearMatches.some((year) => docText.includes(year))) {
          score += 50;
        }
      }

      return { doc, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) return [];
  const topScore = scored[0].score;
  return scored.filter((item) => item.score === topScore).map((item) => item.doc);
}

/**
 * Phân tích câu hỏi tra cứu đích danh Điều/Khoản và nhận diện bộ luật tương ứng.
 */
export function parseExplicitArticleQuery(
  query: string,
  catalog: DocumentCatalogEntry[] = []
): ExplicitArticleQuery | null {
  const norm = query.normalize("NFC").toLowerCase();
  const articleMatch = /(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+(\d+)(?:[^\p{L}\p{N}]|$)/iu.exec(norm);
  if (!articleMatch) return null;

  const articleNumber = parseInt(articleMatch[1], 10);
  if (isNaN(articleNumber) || articleNumber <= 0) return null;

  const clauseMatch = /(?:^|[^\p{L}\p{N}])(?:khoản|khoan)\s+(\d+[a-zđ]?)(?:[^\p{L}\p{N}]|$)/iu.exec(norm);
  const clauseNumber = clauseMatch ? clauseMatch[1].toLowerCase() : undefined;

  const matchedDocs = matchDocumentsInText(query, catalog);
  if (matchedDocs.length > 0) {
    return {
      articleNumber,
      clauseNumber,
      matchedDocumentIds: matchedDocs.map((doc) => doc.id),
    };
  }

  const documentHint = extractFallbackDocumentHint(stripVietnameseDiacritics(query));
  return { articleNumber, clauseNumber, documentHint };
}

