import type { Citation, LegalSearchQuery } from "@legal-mind/legal-schemas";
import { getDbPool, embeddingService } from "@legal-mind/db";
import {
  expandLayQueryToLegalQueries,
  extractEnumerationKeywordPhrase,
  extractStatutoryCrossReferences,
  isEnumerationQuery,
} from "./query-reformulator";
import {
  matchDocumentsInText,
  parseExplicitArticleQuery,
  type DocumentCatalogEntry,
  type ExplicitArticleQuery,
} from "./explicit-article";
import {
  MIN_RELEVANCE_SCORE,
  QUERY_STOP_WORDS,
  STRONG_RELEVANCE_SCORE,
  formatDatabaseDate,
  hasLexicalSupport,
  mapRowToCitation,
  normalizeForLexicalMatch,
} from "./citation-mapper";
import {
  matchCollectionIdsForScope,
  type LegalCollectionEntry,
} from "./scope-resolver";

export {
  matchDocumentsInText,
  parseExplicitArticleQuery,
  type DocumentCatalogEntry,
  type ExplicitArticleQuery,
};

export class LegalRAGService {
  private documentCatalogCache: { entries: DocumentCatalogEntry[]; expiresAt: number } | null = null;
  private collectionCatalogCache: { entries: LegalCollectionEntry[]; expiresAt: number } | null = null;

  async getCollectionCatalog(): Promise<LegalCollectionEntry[]> {
    const now = Date.now();
    if (this.collectionCatalogCache && this.collectionCatalogCache.expiresAt > now) {
      return this.collectionCatalogCache.entries;
    }
    const pool = getDbPool();
    const res = await pool.query<{ id: string; name: string; documentCount: number }>(
      `SELECT lc.id, lc.name, count(lcd.document_id)::int AS "documentCount"
       FROM legal_collections lc
       LEFT JOIN legal_collection_documents lcd ON lcd.collection_id = lc.id
       GROUP BY lc.id, lc.name
       ORDER BY lc.name;`
    );
    const entries = res.rows;
    this.collectionCatalogCache = { entries, expiresAt: now + 60_000 };
    return entries;
  }

  async resolveCollectionIdsForScope(scope?: string): Promise<string[] | undefined> {
    if (!scope?.trim()) return undefined;
    try {
      const collections = await this.getCollectionCatalog();
      return matchCollectionIdsForScope(scope, collections);
    } catch {
      return undefined;
    }
  }

  async getDocumentCatalog(): Promise<DocumentCatalogEntry[]> {
    const now = Date.now();
    if (this.documentCatalogCache && this.documentCatalogCache.expiresAt > now) {
      return this.documentCatalogCache.entries;
    }
    const pool = getDbPool();
    const res = await pool.query<{ id: string; title: string; code_number: string }>(
      `SELECT id, title, code_number FROM legal_documents ORDER BY title;`
    );
    const entries = res.rows.map((row) => ({
      id: row.id,
      title: row.title,
      codeNumber: row.code_number,
    }));
    this.documentCatalogCache = { entries, expiresAt: now + 60_000 };
    return entries;
  }

  private async attachArticleIntros(citations: Citation[]): Promise<Citation[]> {
    const clauseCitations = citations.filter((c) => c.clauseNumber);
    if (clauseCitations.length === 0) return citations;

    const uniqueKeys = new Map<string, { documentId: string; articleNumber: number }>();
    for (const c of clauseCitations) {
      const key = `${c.documentId}|${c.articleNumber}`;
      if (!uniqueKeys.has(key)) {
        uniqueKeys.set(key, { documentId: c.documentId, articleNumber: c.articleNumber });
      }
    }

    const docIds = Array.from(new Set(Array.from(uniqueKeys.values()).map((k) => k.documentId)));
    const artNums = Array.from(new Set(Array.from(uniqueKeys.values()).map((k) => k.articleNumber)));

    try {
      const pool = getDbPool();
      const introRes = await pool.query<{
        document_id: string;
        article_number: number;
        content: string;
      }>(
        `SELECT DISTINCT ON (c.document_id, c.article_number)
                c.document_id, c.article_number, c.content
         FROM legal_chunks c
         WHERE c.document_id = ANY($1::varchar[])
           AND c.article_number = ANY($2::int[])
           AND c.clause_number IS NULL
           AND c.sort_order = 0
           AND c.is_latest = TRUE
           AND EXISTS (
             SELECT 1 FROM legal_chunks sub
             WHERE sub.document_id = c.document_id
               AND sub.article_number = c.article_number
               AND sub.clause_number IS NOT NULL
               AND sub.is_latest = TRUE
           )
         ORDER BY c.document_id, c.article_number, c.created_at ASC;`,
        [docIds, artNums]
      );

      if (introRes.rows.length === 0) return citations;

      const introMap = new Map<string, string>();
      for (const r of introRes.rows) {
        introMap.set(`${r.document_id}|${r.article_number}`, r.content.trim());
      }

      return citations.map((c) => {
        if (!c.clauseNumber) return c;
        const intro = introMap.get(`${c.documentId}|${c.articleNumber}`);
        if (!intro) return c;
        const trimmedSnippet = c.contentSnippet.trim();
        if (trimmedSnippet.startsWith(intro)) return c;
        return {
          ...c,
          contentSnippet: `${intro}\n${trimmedSnippet}`,
        };
      });
    } catch (err) {
      console.warn("attachArticleIntros failed:", err);
      return citations;
    }
  }

  private async searchExplicitArticle(
    explicit: ExplicitArticleQuery,
    queryData: LegalSearchQuery
  ): Promise<Citation[]> {
    const pool = getDbPool();
    const limit = explicit.clauseNumber !== undefined ? Math.max(queryData.limit || 6, 6) : Math.max(queryData.limit || 50, 50);

    const query = `
      SELECT 
        c.id, 
        c.document_id, 
        d.title as doc_title, 
        d.code_number, 
        d.document_type,
        c.article_number, 
        c.article_title, 
        c.clause_number, 
        c.sort_order,
        c.is_latest,
        c.effective_from as chunk_effective_from,
        c.amended_by_doc_code,
        c.amendment_note,
        c.amendment_action,
        c.content, 
        d.status,
        d.issued_date,
        d.effective_date, 
        d.official_source_url,
        amd.issued_date as amended_issued_date,
        amd.effective_date as amended_effective_date,
        amd.official_source_url as amended_official_url
      FROM legal_chunks c
      JOIN legal_documents d ON c.document_id = d.id
      LEFT JOIN LATERAL (
        SELECT issued_date, effective_date, official_source_url
        FROM legal_documents
        WHERE code_number = c.amended_by_doc_code
        LIMIT 1
      ) amd ON TRUE
      WHERE c.article_number = $1
        AND (
          $2::varchar[] IS NULL
          OR c.document_id = ANY($2::varchar[])
        )
        AND (
          $3::text IS NULL 
          OR unaccent(d.title) ILIKE '%' || unaccent($3) || '%' 
          OR d.id ILIKE '%' || $3 || '%'
        )
        AND ($4::varchar[] IS NULL OR d.document_type = ANY($4::varchar[]))
        AND ($5::varchar[] IS NULL OR d.status = ANY($5::varchar[]))
        AND (
          $9::varchar[] IS NULL
          OR EXISTS (
            SELECT 1 FROM legal_collection_documents lcd
            WHERE lcd.document_id = d.id AND lcd.collection_id = ANY($9::varchar[])
          )
        )
        AND (
          NOT $6::boolean
          OR (
            c.is_latest = TRUE
            AND (c.effective_from IS NULL OR c.effective_from <= CURRENT_DATE)
            AND d.status = 'ACTIVE'
            AND d.effective_date <= CURRENT_DATE
          )
        )
      ORDER BY 
        CASE WHEN $7::text IS NOT NULL AND c.clause_number = $7 THEN 0 ELSE 1 END,
        c.sort_order ASC NULLS FIRST,
        c.clause_number ASC NULLS FIRST,
        c.id ASC
      LIMIT $8;
    `;

    const res = await pool.query(query, [
      explicit.articleNumber,
      explicit.matchedDocumentIds?.length ? explicit.matchedDocumentIds : null,
      explicit.matchedDocumentIds?.length ? null : (explicit.documentHint ?? null),
      queryData.documentTypes?.length ? queryData.documentTypes : null,
      queryData.statusFilter?.length ? queryData.statusFilter : null,
      queryData.effectiveOnly,
      explicit.clauseNumber ?? null,
      limit,
      queryData.collectionIds?.length ? queryData.collectionIds : null,
    ]);

    if (res.rows.length === 0) return [];

    const mapped = res.rows.map((row) =>
      mapRowToCitation(
        row,
        explicit.clauseNumber && row.clause_number === explicit.clauseNumber ? 0.99 : 0.96
      )
    );
    return this.attachArticleIntros(mapped);
  }

  async getIndexedDocumentMetadata(): Promise<Array<{
    documentTitle: string;
    articleCount: number;
    issuedDate: string;
    effectiveDate: string;
    status: string;
    issuingAuthority: string | null;
  }>> {
    const pool = getDbPool();
    const result = await pool.query<{ documentTitle: string; articleCount: number; issuedDate: string; effectiveDate: string; status: string; issuingAuthority: string | null }>(
      `SELECT d.title AS "documentTitle", count(DISTINCT c.article_number)::int AS "articleCount",
              d.issued_date::text AS "issuedDate",
              d.effective_date::text AS "effectiveDate", d.status,
              d.issuing_authority AS "issuingAuthority"
       FROM legal_documents d
       JOIN legal_chunks c ON c.document_id = d.id
      GROUP BY d.id, d.title, d.issued_date, d.effective_date, d.status, d.issuing_authority
       ORDER BY d.title;`
    );
    return result.rows;
  }

  async search(queryData: LegalSearchQuery): Promise<Citation[]> {
    const rawQuery = queryData.query.trim();
    if (!rawQuery) return [];

    try {
      // 1. Check for explicit article reference (e.g. "Điều 260 Luật Đất đai", "khoản 2 điều 91")
      const catalog = await this.getDocumentCatalog();
      const explicit = parseExplicitArticleQuery(rawQuery, catalog);
      if (explicit) {
        const explicitResults = await this.searchExplicitArticle(explicit, queryData);
        if (explicitResults.length > 0) {
          return explicitResults;
        }
        // User named a specific law not present in DB: do not fall back to unrelated laws
        if (explicit.documentHint && !explicit.matchedDocumentIds?.length) {
          return [];
        }
      }

      const pool = getDbPool();

      // Generate 1536D embedding for query
      const queryVector = await embeddingService.generateEmbedding(rawQuery);
      const queryVecStr = `[${queryVector.join(",")}]`;

      const hybridQuery = `
        SELECT 
          c.id, 
          c.document_id, 
          d.title as doc_title, 
          d.code_number, 
          d.document_type,
          c.article_number, 
          c.article_title, 
          c.clause_number, 
          c.sort_order,
          c.is_latest,
          c.effective_from as chunk_effective_from,
          c.amended_by_doc_code,
          c.amendment_note,
          c.amendment_action,
          c.content, 
          d.status,
          d.issued_date,
          d.effective_date, 
          d.official_source_url,
          amd.issued_date as amended_issued_date,
          amd.effective_date as amended_effective_date,
          amd.official_source_url as amended_official_url,
          (1 - (c.embedding <=> $1::vector)) as vector_score,
          coalesce(ts_rank_cd(c.search_vector, plainto_tsquery('simple', unaccent($2))), 0) as text_score,
          (
            0.65 * (1 - (c.embedding <=> $1::vector)) + 
            0.35 * coalesce(ts_rank_cd(c.search_vector, plainto_tsquery('simple', unaccent($2))), 0)
          ) as hybrid_relevance
        FROM legal_chunks c
        JOIN legal_documents d ON c.document_id = d.id
        LEFT JOIN LATERAL (
          SELECT issued_date, effective_date, official_source_url
          FROM legal_documents
          WHERE code_number = c.amended_by_doc_code
          LIMIT 1
        ) amd ON TRUE
        WHERE ($4::varchar[] IS NULL OR d.document_type = ANY($4::varchar[]))
          AND ($5::varchar[] IS NULL OR d.status = ANY($5::varchar[]))
          AND (
            $7::varchar[] IS NULL
            OR EXISTS (
              SELECT 1 FROM legal_collection_documents lcd
              WHERE lcd.document_id = d.id AND lcd.collection_id = ANY($7::varchar[])
            )
          )
          AND (
            NOT $6::boolean
            OR (
              c.is_latest = TRUE
              AND (c.effective_from IS NULL OR c.effective_from <= CURRENT_DATE)
              AND d.status = 'ACTIVE'
              AND d.effective_date <= CURRENT_DATE
            )
          )
        ORDER BY 
          -- Prioritize exact article title match, then hybrid score
          (c.search_vector @@ plainto_tsquery('simple', unaccent($2))) DESC,
          hybrid_relevance DESC
        LIMIT $3;
      `;

      const res = await pool.query(hybridQuery, [
        queryVecStr,
        rawQuery,
        queryData.limit,
        queryData.documentTypes?.length ? queryData.documentTypes : null,
        queryData.statusFilter?.length ? queryData.statusFilter : null,
        queryData.effectiveOnly,
        queryData.collectionIds?.length ? queryData.collectionIds : null,
      ]);

      if (res.rows.length > 0) {
        const citations = res.rows.map((row) =>
          mapRowToCitation(row, Number(row.vector_score ? row.vector_score.toFixed(3) : 0.95))
        );

        const supportedCitations = citations.filter((citation) => {
          const score = citation.relevanceScore ?? 0;
          return score >= STRONG_RELEVANCE_SCORE || (score >= MIN_RELEVANCE_SCORE && hasLexicalSupport(rawQuery, citation));
        });
        return this.attachArticleIntros(supportedCitations);
      }
    } catch (dbError) {
      console.error("PostgreSQL legal search failed; returning no unverified fallback citations.", dbError);
      throw new Error("Không thể tra cứu kho dữ liệu pháp luật. Vui lòng thử lại sau.", { cause: dbError });
    }
    return [];
  }

  async searchMultiQuery(
    queries: string[],
    options: {
      limit?: number;
      effectiveOnly?: boolean;
      documentTypes?: LegalSearchQuery["documentTypes"];
      statusFilter?: LegalSearchQuery["statusFilter"];
      collectionIds?: string[];
    } = {}
  ): Promise<Citation[]> {
    const validQueries = queries.map((q) => q.trim()).filter((q) => q.length > 0);
    if (validQueries.length === 0) return [];

    const limit = options.limit ?? 6;
    const searchPromises = validQueries.map((query) =>
      this.search({
        query,
        limit: Math.max(limit, 5),
        effectiveOnly: options.effectiveOnly ?? true,
        documentTypes: options.documentTypes,
        statusFilter: options.statusFilter,
        collectionIds: options.collectionIds,
      }).catch((err) => {
        console.warn(`Sub-query search failed for "${query}":`, err);
        return [] as Citation[];
      })
    );

    const queryResults = await Promise.all(searchPromises);

    // Apply Reciprocal Rank Fusion (RRF)
    const k = 60;
    const citationMap = new Map<string, Citation>();
    const rrfScores = new Map<string, number>();

    queryResults.forEach((citations) => {
      citations.forEach((citation, rank) => {
        const id = citation.id;
        citationMap.set(id, citation);
        const currentScore = rrfScores.get(id) ?? 0;
        rrfScores.set(id, currentScore + 1 / (k + (rank + 1)));
      });
    });

    const sortedCitations = Array.from(citationMap.values()).sort((a, b) => {
      const scoreA = rrfScores.get(a.id) ?? 0;
      const scoreB = rrfScores.get(b.id) ?? 0;
      return scoreB - scoreA;
    });

    // Guarantee per-subquery diversity so one high-overlap topic cannot crowd out other sub-questions
    if (validQueries.length <= 1 || limit <= validQueries.length) {
      return sortedCitations.slice(0, limit);
    }

    const selectedIds = new Set<string>();
    const selected: Citation[] = [];
    const perQueryGuaranteed = Math.min(2, Math.floor(limit / validQueries.length));

    for (const citations of queryResults) {
      let added = 0;
      for (const citation of citations) {
        if (added >= perQueryGuaranteed || selected.length >= limit) break;
        if (!selectedIds.has(citation.id)) {
          selectedIds.add(citation.id);
          selected.push(citation);
          added++;
        }
      }
    }

    for (const citation of sortedCitations) {
      if (selected.length >= limit) break;
      if (!selectedIds.has(citation.id)) {
        selectedIds.add(citation.id);
        selected.push(citation);
      }
    }

    return selected.sort((a, b) => (rrfScores.get(b.id) ?? 0) - (rrfScores.get(a.id) ?? 0));
  }

  async getCitationById(id: string): Promise<Citation | null> {
    try {
      const pool = getDbPool();
      const res = await pool.query(
        `SELECT c.id, c.document_id, d.title as doc_title, d.code_number, d.document_type,
                c.article_number, c.article_title, c.clause_number, c.sort_order, c.is_latest,
                c.effective_from as chunk_effective_from,
                c.amended_by_doc_code, c.amendment_note, c.amendment_action,
                c.content, d.status,
                d.issued_date, d.effective_date, d.official_source_url,
                amd.issued_date as amended_issued_date,
                amd.effective_date as amended_effective_date,
                amd.official_source_url as amended_official_url
         FROM legal_chunks c
         JOIN legal_documents d ON c.document_id = d.id
         LEFT JOIN LATERAL (
           SELECT issued_date, effective_date, official_source_url
           FROM legal_documents
           WHERE code_number = c.amended_by_doc_code
           LIMIT 1
         ) amd ON TRUE
        WHERE c.id::text = $1::text
          OR c.document_id || '-art-' || c.article_number::text = $1::text
         LIMIT 1;`,
        [id]
      );
      if (res.rows.length > 0) {
        const [enriched] = await this.attachArticleIntros([mapRowToCitation(res.rows[0], 0.98)]);
        return enriched ?? null;
      }
    } catch (dbError) {
      console.error("PostgreSQL citation lookup failed.", dbError);
      throw new Error("Không thể tải trích dẫn từ cơ sở dữ liệu. Vui lòng thử lại sau.", { cause: dbError });
    }
    return null;
  }

  async fetchSpecificArticles(
    documentId: string,
    articleNumbers: number[],
    effectiveOnly: boolean = true,
    collectionIds?: string[]
  ): Promise<Citation[]> {
    if (articleNumbers.length === 0) return [];
    try {
      const pool = getDbPool();
      const res = await pool.query(
        `SELECT 
          c.id, 
          c.document_id, 
          d.title as doc_title, 
          d.code_number, 
          d.document_type,
          c.article_number, 
          c.article_title, 
          c.clause_number, 
          c.sort_order,
          c.is_latest,
          c.amended_by_doc_code,
          c.amendment_note,
          c.amendment_action,
          c.content, 
          d.status,
          d.issued_date,
          d.effective_date, 
          d.official_source_url
        FROM legal_chunks c
        JOIN legal_documents d ON c.document_id = d.id
        WHERE (c.document_id = $1 OR d.id ILIKE '%' || $1 || '%')
          AND c.article_number = ANY($2::int[])
          AND (
            $4::varchar[] IS NULL
            OR EXISTS (
              SELECT 1 FROM legal_collection_documents lcd
              WHERE lcd.document_id = d.id AND lcd.collection_id = ANY($4::varchar[])
            )
          )
          AND (
            NOT $3::boolean
            OR (c.is_latest = TRUE AND d.status = 'ACTIVE' AND d.effective_date <= CURRENT_DATE)
          )
        ORDER BY c.article_number ASC, c.sort_order ASC NULLS FIRST;`,
        [documentId, articleNumbers, effectiveOnly, collectionIds?.length ? collectionIds : null]
      );

      return this.attachArticleIntros(
        res.rows.map((row) => ({
          id: row.id,
          documentId: row.document_id,
          documentTitle: row.doc_title,
          documentCode: row.code_number,
          documentType: row.document_type,
          articleNumber: row.article_number,
          articleTitle: row.article_title,
          clauseNumber: row.clause_number ?? undefined,
          sortOrder: row.sort_order !== null ? Number(row.sort_order) : undefined,
          isLatest: row.is_latest ?? true,
          amendedBy: row.amended_by_doc_code ?? (row.amendment_action !== "ORIGINAL" ? row.amendment_note : undefined),
          amendmentAction: row.amendment_action ?? undefined,
          contentSnippet: row.content,
          status: row.status,
          issuedDate: formatDatabaseDate(row.issued_date),
          effectiveDate: formatDatabaseDate(row.effective_date),
          officialUrl: row.official_source_url,
          relevanceScore: 0.96,
        }))
      );
    } catch (err) {
      console.warn("fetchSpecificArticles failed:", err);
      return [];
    }
  }

  async resolveCrossReferences(
    citations: Citation[],
    query: string,
    effectiveOnly: boolean = true
  ): Promise<Citation[]> {
    if (citations.length === 0) return citations;

    const existingArticleKeys = new Set(citations.map((c) => `${c.documentId}-${c.articleNumber}`));
    const newCitations: Citation[] = [];

    const normQuery = normalizeForLexicalMatch(query);
    const queryTerms = normQuery
      .split(/[^\p{L}\p{N}]+/u)
      .filter((term) => term.length > 2 && !QUERY_STOP_WORDS.has(term) && !/^\d+$/.test(term));

    for (const citation of citations) {
      const referencedArticles = extractStatutoryCrossReferences(citation.contentSnippet);
      const unretrieved = referencedArticles.filter(
        (artNum) => !existingArticleKeys.has(`${citation.documentId}-${artNum}`)
      );

      if (unretrieved.length === 0) continue;

      const candidates = await this.fetchSpecificArticles(citation.documentId, unretrieved, effectiveOnly);

      for (const candidate of candidates) {
        const candidateText = normalizeForLexicalMatch(`${candidate.articleTitle} ${candidate.contentSnippet}`);
        let matchCount = 0;
        for (const term of queryTerms) {
          if (candidateText.includes(term)) matchCount++;
        }
        if (matchCount >= 2 || (unretrieved.length <= 2 && matchCount >= 1)) {
          const key = `${candidate.documentId}-${candidate.articleNumber}`;
          if (!existingArticleKeys.has(key)) {
            newCitations.push(candidate);
            existingArticleKeys.add(key);
          }
        }
      }
    }

    return [...citations, ...newCitations];
  }

  async searchEnumerationByPhrase(
    phrase: string,
    queryData: LegalSearchQuery,
    limit = 25,
    prioritizeCrimeTitles = false
  ): Promise<Citation[]> {
    const cleaned = phrase.trim();
    if (!cleaned) return [];
    try {
      const pool = getDbPool();
      const res = await pool.query(
        `WITH matched_articles AS (
          SELECT DISTINCT ON (c.document_id, c.article_number)
            c.id,
            c.document_id,
            d.title as doc_title,
            d.code_number,
            d.document_type,
            c.article_number,
            c.article_title,
            c.clause_number,
            c.sort_order,
            c.is_latest,
            c.effective_from as chunk_effective_from,
            c.amended_by_doc_code,
            c.amendment_note,
            c.amendment_action,
            c.content,
            d.status,
            d.issued_date,
            d.effective_date,
            d.official_source_url,
            amd.issued_date as amended_issued_date,
            amd.effective_date as amended_effective_date,
            amd.official_source_url as amended_official_url
          FROM legal_chunks c
          JOIN legal_documents d ON c.document_id = d.id
          LEFT JOIN LATERAL (
            SELECT issued_date, effective_date, official_source_url
            FROM legal_documents
            WHERE code_number = c.amended_by_doc_code
            LIMIT 1
          ) amd ON TRUE
          WHERE c.search_vector @@ phraseto_tsquery('simple', unaccent($1))
            AND ($2::varchar[] IS NULL OR d.document_type = ANY($2::varchar[]))
            AND ($3::varchar[] IS NULL OR d.status = ANY($3::varchar[]))
            AND (
              $5::varchar[] IS NULL
              OR EXISTS (
                SELECT 1 FROM legal_collection_documents lcd
                WHERE lcd.document_id = d.id AND lcd.collection_id = ANY($5::varchar[])
              )
            )
            AND (
              NOT $4::boolean
              OR (
                c.is_latest = TRUE
                AND (c.effective_from IS NULL OR c.effective_from <= CURRENT_DATE)
                AND d.status = 'ACTIVE'
                AND d.effective_date <= CURRENT_DATE
              )
            )
          ORDER BY c.document_id, c.article_number ASC, c.sort_order DESC NULLS LAST
        )
        SELECT * FROM matched_articles
        ORDER BY
          CASE WHEN $7::boolean AND unaccent(coalesce(article_title, '')) ILIKE 'toi %' THEN 0 ELSE 1 END,
          article_number ASC
        LIMIT $6;`,
        [
          cleaned,
          queryData.documentTypes?.length ? queryData.documentTypes : null,
          queryData.statusFilter?.length ? queryData.statusFilter : null,
          queryData.effectiveOnly ?? true,
          queryData.collectionIds?.length ? queryData.collectionIds : null,
          limit,
          prioritizeCrimeTitles,
        ]
      );

      if (res.rows.length === 0) return [];
      return this.attachArticleIntros(res.rows.map((row) => mapRowToCitation(row, 0.9)));
    } catch (err) {
      console.warn("searchEnumerationByPhrase failed:", err);
      return [];
    }
  }

  async searchWithReformulation(
    queryData: LegalSearchQuery
  ): Promise<{ citations: Citation[]; expandedQueries: string[] }> {
    const rawQuery = queryData.query.trim();
    if (!rawQuery) return { citations: [], expandedQueries: [] };

    const isEnumQuery = isEnumerationQuery(rawQuery);
    const enumPhrase = isEnumQuery ? extractEnumerationKeywordPhrase(rawQuery) : null;
    const prioritizeCrimeTitles = isEnumQuery && /(?:tội\s+danh|tội\s+nào|những\s+tội|các\s+tội)/i.test(rawQuery);

    const [{ queries: expandedQueries, articleHints }, enumCitations] = await Promise.all([
      expandLayQueryToLegalQueries(rawQuery),
      enumPhrase
        ? this.searchEnumerationByPhrase(enumPhrase, queryData, 25, prioritizeCrimeTitles)
        : Promise.resolve([] as Citation[]),
    ]);

    let citations: Citation[];
    if (expandedQueries.length > 1) {
      const multiResults = await this.searchMultiQuery(expandedQueries, {
        limit: Math.max(queryData.limit || 6, 8),
        effectiveOnly: queryData.effectiveOnly ?? true,
        documentTypes: queryData.documentTypes,
        statusFilter: queryData.statusFilter,
        collectionIds: queryData.collectionIds,
      });
      // Prevent LLM-expanded queries from drifting into unrelated laws on out-of-corpus questions
      citations = multiResults.filter(
        (c) => (c.relevanceScore ?? 0) >= 0.72 || ((c.relevanceScore ?? 0) >= 0.62 && hasLexicalSupport(rawQuery, c))
      );
    } else {
      citations = await this.search({
        ...queryData,
        limit: Math.max(queryData.limit || 6, 8),
      });
    }

    // Include hinted articles from domain patterns dynamically via document catalog
    if (articleHints.length > 0) {
      const catalog = await this.getDocumentCatalog().catch(() => []);
      const existingArticleKeys = new Set(citations.map((c) => `${c.documentId}-${c.articleNumber}`));
      for (const hint of articleHints) {
        if (!hint.documentHint) continue;
        const matchedDocs = matchDocumentsInText(hint.documentHint, catalog);
        for (const doc of matchedDocs) {
          if (!existingArticleKeys.has(`${doc.id}-${hint.articleNumber}`)) {
            const hintCitations = await this.fetchSpecificArticles(
              doc.id,
              [hint.articleNumber],
              queryData.effectiveOnly ?? true,
              queryData.collectionIds
            );
            if (hintCitations.length > 0) {
              citations.push(...hintCitations);
              existingArticleKeys.add(`${doc.id}-${hint.articleNumber}`);
            }
          }
        }
      }
    }

    // Resolve statutory cross-references
    citations = await this.resolveCrossReferences(citations, rawQuery, queryData.effectiveOnly ?? true);

    // Deduplicate by citation id (prioritize enumeration matches when present)
    const combinedCitations = enumCitations.length > 0 ? [...enumCitations, ...citations] : citations;
    const uniqueMap = new Map<string, Citation>();
    for (const c of combinedCitations) {
      if (!uniqueMap.has(c.id)) {
        uniqueMap.set(c.id, c);
      }
    }

    const maxResults = enumCitations.length > 0 ? 25 : Math.max(queryData.limit || 6, 8);
    return {
      citations: Array.from(uniqueMap.values()).slice(0, maxResults),
      expandedQueries,
    };
  }
}
