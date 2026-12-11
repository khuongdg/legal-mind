import type { Citation } from "@legal-mind/legal-schemas";

export const MIN_RELEVANCE_SCORE = 0.48;
export const STRONG_RELEVANCE_SCORE = 0.65;

export const QUERY_STOP_WORDS = new Set([
  "bao", "bên", "bị", "bỏ", "bước", "các", "cấp", "có", "của", "đăng", "để", "được", "gì",
  "giấy", "hàng", "hay", "hóa", "hợp", "khai", "ký", "khi", "không", "là", "làm", "một", "nào", "năm",
  "người", "như", "những", "ở", "phải", "phép", "quy", "sao", "thác", "thế", "thì",
  "theo", "thủ", "tại", "từ", "trình", "tục", "và", "về", "việc", "với",
]);

export function normalizeForLexicalMatch(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("vi");
}

export function hasLexicalSupport(query: string, citation: Citation): boolean {
  const rawTokens = normalizeForLexicalMatch(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 0);
  const queryTerms = Array.from(
    new Set(rawTokens.filter((term) => term.length >= 2 && !QUERY_STOP_WORDS.has(term) && !/^\d+$/.test(term)))
  );
  const sourceText = normalizeForLexicalMatch(
    `${citation.articleTitle} ${citation.contentSnippet} ${citation.documentTitle}`
  );
  const sourceWords = new Set(sourceText.split(/[^\p{L}\p{N}]+/u).filter(Boolean));

  // For short queries (<= 8 tokens), 1 exact 2-word domain phrase is sufficient;
  // for longer queries, require at least 2 distinct 2-word phrases or 3 distinct domain words.
  const requiredBigrams = rawTokens.length <= 8 ? 1 : 2;
  const sourceNormalizedWords = sourceText.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const sourceBigramSet = new Set<string>();
  for (let i = 0; i < sourceNormalizedWords.length - 1; i++) {
    sourceBigramSet.add(`${sourceNormalizedWords[i]} ${sourceNormalizedWords[i + 1]}`);
  }
  let matchedBigrams = 0;
  for (let i = 0; i < rawTokens.length - 1; i++) {
    const a = rawTokens[i];
    const b = rawTokens[i + 1];
    if (QUERY_STOP_WORDS.has(a) || QUERY_STOP_WORDS.has(b)) continue;
    if (a.length < 2 || b.length < 2 || /^\d+$/.test(a) || /^\d+$/.test(b)) continue;
    if (sourceBigramSet.has(`${a} ${b}`)) matchedBigrams++;
    if (matchedBigrams >= requiredBigrams) return true;
  }

  let matchedTerms = 0;
  for (const term of queryTerms) {
    if (sourceWords.has(term)) matchedTerms++;
    if (matchedTerms >= 3) return true;
  }
  return false;
}

export function formatDatabaseDate(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

export function mapRowToCitation(row: any, relevanceScore: number): Citation {
  return {
    id: row.id,
    documentId: row.document_id,
    documentTitle: row.doc_title,
    documentCode: row.code_number,
    documentType: row.document_type,
    articleNumber: row.article_number,
    articleTitle: row.article_title,
    clauseNumber: row.clause_number ?? undefined,
    sortOrder: row.sort_order !== null && row.sort_order !== undefined ? Number(row.sort_order) : undefined,
    isLatest: row.is_latest ?? true,
    amendedBy: row.amended_by_doc_code ?? (row.amendment_action && row.amendment_action !== "ORIGINAL" ? row.amendment_note : undefined),
    amendmentAction: row.amendment_action ?? undefined,
    contentSnippet: row.content,
    status: row.status,
    issuedDate: formatDatabaseDate(row.amended_issued_date ?? row.issued_date),
    effectiveDate: formatDatabaseDate(row.chunk_effective_from ?? row.amended_effective_date ?? row.effective_date),
    officialUrl: row.amended_official_url ?? row.official_source_url,
    relevanceScore,
  };
}
