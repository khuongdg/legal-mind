import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDbPool } from "./client";
import { embeddingService } from "./embeddings";
import { syncIngestedLawsToGoogleSheet } from "./sync-google-sheet";

interface IngestCollection {
  id: string;
  name: string;
  description?: string;
}

interface IngestHandoff {
  configVersion: number;
  collections: IngestCollection[];
  lawIds: string[];
  amendmentIds?: string[];
}

interface LegalChunk {
  articleNumber: number;
  articleTitle: string;
  clauseNumber?: string | number;
  sortOrder?: number;
  isLatest?: boolean;
  effectiveFrom?: string;
  effectiveTo?: string;
  amendmentAction?: string;
  amendedByDocCode?: string;
  amendmentNote?: string;
  content: string;
  contextPrefix: string;
}

interface LegalDocument {
  id: string;
  title: string;
  codeNumber: string;
  documentType: string;
  issuingAuthority: string;
  issuedDate: string;
  effectiveDate: string;
  status: string;
  officialSourceUrl: string;
  collections: string[];
  sourceHash: string;
  chunks: LegalChunk[];
  embeddedPatches?: AmendmentPatch[];
}

interface InlineTextEdit {
  op: "INSERT_START" | "INSERT_END" | "INSERT_BEFORE" | "INSERT_AFTER" | "REPLACE" | "DELETE";
  text: string;
  anchor?: string;
  contextAnchor?: string;
  contextPos?: "BEFORE" | "AFTER";
}

interface AmendmentPatch {
  action: "MODIFIED" | "ADDED" | "ABOLISHED";
  targetScope: "ARTICLE" | "CLAUSE" | "POINT" | "SECTION" | "CHAPTER";
  targetDocumentId?: string;
  articleNumber: number;
  articleCode?: string | null;
  articleTitle?: string | null;
  clauseNumber?: string | null;
  sortOrder?: number;
  pointLetter?: string | null;
  afterPointLetter?: string | null;
  sectionCode?: string | null;
  chapterCode?: string | null;
  content: string;
  textEdits?: InlineTextEdit[];
  rawInstruction?: string;
  amendedByDocCode?: string;
  effectiveFrom?: string;
}

interface AmendmentDocument {
  id: string;
  title: string;
  codeNumber: string;
  documentType: string;
  issuingAuthority: string;
  issuedDate: string;
  effectiveDate: string;
  status: string;
  officialSourceUrl: string;
  collections: string[];
  sourceHash: string;
  isAmendment: true;
  targetDocumentId: string;
  targetDocumentIds?: string[];
  targetDocumentTitle?: string;
  chunks?: LegalChunk[];
  patches: AmendmentPatch[];
}

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(currentDirectory, "../../..");
const dataDirectory = path.join(repositoryRoot, "scripts", "data");
const handoffPath = path.join(dataDirectory, "ingest-manifest.json");

function validateDocument(value: unknown, expectedId: string): LegalDocument {
  if (!value || typeof value !== "object") {
    throw new Error(`Parsed document ${expectedId} is not a JSON object.`);
  }
  const document = value as Partial<LegalDocument>;
  if (document.id !== expectedId) {
    throw new Error(`Parsed document ID mismatch: expected ${expectedId}, got ${document.id}.`);
  }
  if (!/^[a-f0-9]{64}$/.test(document.sourceHash ?? "")) {
    throw new Error(`Parsed document ${expectedId} is missing a valid source hash.`);
  }
  if (!Array.isArray(document.collections) || !Array.isArray(document.chunks) || document.chunks.length === 0) {
    throw new Error(`Parsed document ${expectedId} must contain collections and at least one chunk.`);
  }
  return document as LegalDocument;
}

async function upsertCollections(collections: IngestCollection[]) {
  const pool = getDbPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const collection of collections) {
      await client.query(
        `INSERT INTO legal_collections (id, name, description)
         VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           updated_at = NOW();`,
        [collection.id, collection.name, collection.description ?? null]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function ingestDocument(document: LegalDocument, collectionIds: Set<string>) {
  const unknownCollections = document.collections.filter((id) => !collectionIds.has(id));
  if (unknownCollections.length > 0) {
    throw new Error(`${document.id} references unknown collections: ${unknownCollections.join(", ")}`);
  }

  const pool = getDbPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query<{ source_hash: string | null }>(
      "SELECT source_hash FROM legal_documents WHERE id = $1 FOR UPDATE;",
      [document.id]
    );
    const needsChunkRefresh = existing.rows[0]?.source_hash !== document.sourceHash;

    await client.query(
      `INSERT INTO legal_documents
         (id, title, code_number, document_type, issuing_authority, issued_date,
          effective_date, status, official_source_url, source_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         code_number = EXCLUDED.code_number,
         document_type = EXCLUDED.document_type,
         issuing_authority = EXCLUDED.issuing_authority,
         issued_date = EXCLUDED.issued_date,
         effective_date = EXCLUDED.effective_date,
         status = EXCLUDED.status,
         official_source_url = EXCLUDED.official_source_url,
         source_hash = EXCLUDED.source_hash,
         updated_at = NOW();`,
      [
        document.id,
        document.title,
        document.codeNumber,
        document.documentType,
        document.issuingAuthority,
        document.issuedDate,
        document.effectiveDate,
        document.status,
        document.officialSourceUrl,
        document.sourceHash,
      ]
    );

    await client.query("DELETE FROM legal_collection_documents WHERE document_id = $1;", [document.id]);
    for (const collectionId of document.collections) {
      await client.query(
        `INSERT INTO legal_collection_documents (collection_id, document_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING;`,
        [collectionId, document.id]
      );
    }

    if (needsChunkRefresh) {
      // Cache existing embeddings by (context_prefix + content) so unchanged chunks don't re-call the API
      const existingChunksRes = await client.query<{ context_prefix: string; content: string; embedding_text: string }>(
        `SELECT context_prefix, content, embedding::text AS embedding_text
         FROM legal_chunks
         WHERE document_id = $1 AND embedding IS NOT NULL;`,
        [document.id]
      );
      const cachedEmbeddings = new Map<string, string>();
      for (const row of existingChunksRes.rows) {
        cachedEmbeddings.set(`${row.context_prefix}\n${row.content}`, row.embedding_text);
      }

      const missingIndices: number[] = [];
      const missingTexts: string[] = [];
      const resolvedVectors: string[] = new Array(document.chunks.length);

      for (let i = 0; i < document.chunks.length; i++) {
        const chunk = document.chunks[i];
        const key = `${chunk.contextPrefix}\n${chunk.content}`;
        const cached = cachedEmbeddings.get(key);
        if (cached) {
          resolvedVectors[i] = cached;
        } else {
          missingIndices.push(i);
          missingTexts.push(key);
        }
      }

      if (missingTexts.length > 0) {
        const newEmbeddings = await embeddingService.generateBatchEmbeddings(missingTexts, {
          requireProvider: true,
          batchSize: 64,
        });
        for (let j = 0; j < missingIndices.length; j++) {
          resolvedVectors[missingIndices[j]] = `[${newEmbeddings[j].join(",")}]`;
        }
      }

      await client.query("DELETE FROM legal_chunks WHERE document_id = $1;", [document.id]);
      for (let i = 0; i < document.chunks.length; i++) {
        const chunk = document.chunks[i];
        const vector = resolvedVectors[i];
        await client.query(
          `INSERT INTO legal_chunks
             (document_id, article_number, article_title, clause_number, sort_order, is_latest,
              effective_from, effective_to, amendment_action, amended_by_doc_code, amendment_note,
              content, context_prefix, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::vector);`,
          [
            document.id,
            chunk.articleNumber,
            chunk.articleTitle,
            chunk.clauseNumber !== undefined && chunk.clauseNumber !== null ? String(chunk.clauseNumber) : null,
            chunk.sortOrder ?? 0,
            chunk.isLatest ?? true,
            chunk.effectiveFrom ?? null,
            chunk.effectiveTo ?? null,
            chunk.amendmentAction ?? "ORIGINAL",
            chunk.amendedByDocCode ?? null,
            chunk.amendmentNote ?? null,
            chunk.content,
            chunk.contextPrefix,
            vector,
          ]
        );
      }
    }

    await client.query("COMMIT");
    const articleCount = new Set(document.chunks.map((c) => c.articleNumber)).size;
    const clauseCount = document.chunks.filter(
      (c) => c.clauseNumber !== undefined && c.clauseNumber !== null
    ).length;
    return { refreshed: needsChunkRefresh, chunkCount: document.chunks.length, articleCount, clauseCount };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function validateAmendmentDocument(value: unknown, expectedId: string): AmendmentDocument {
  if (!value || typeof value !== "object") {
    throw new Error(`Parsed amendment document ${expectedId} is not a JSON object.`);
  }
  const doc = value as Partial<AmendmentDocument>;
  if (doc.id !== expectedId) {
    throw new Error(`Parsed amendment document ID mismatch: expected ${expectedId}, got ${doc.id}.`);
  }
  if (!doc.isAmendment || !doc.targetDocumentId) {
    throw new Error(`Parsed amendment document ${expectedId} is missing targetDocumentId.`);
  }
  if (!/^[a-f0-9]{64}$/.test(doc.sourceHash ?? "")) {
    throw new Error(`Parsed amendment document ${expectedId} is missing a valid source hash.`);
  }
  if (!Array.isArray(doc.collections) || !Array.isArray(doc.patches)) {
    throw new Error(`Parsed amendment document ${expectedId} must contain collections and patches.`);
  }
  return doc as AmendmentDocument;
}

function applyInlineTextEdits(
  originalText: string,
  edits: InlineTextEdit[]
): { updatedText: string; changed: boolean } {
  let text = originalText;
  let changed = false;

  const isPunctuationStart = (s: string) => /^[,;.:?!)]/.test(s);

  for (const edit of edits) {
    const val = edit.text ?? "";
    if (edit.op === "INSERT_START") {
      const m = text.match(/^((?:[a-zđ]\)|\d+[a-zđ]?\.)\s*)([\s\S]*)$/i);
      if (m) {
        const prefix = m[1];
        let rest = m[2];
        if (/,\s*$/.test(val) && rest.length > 0) {
          rest = rest.charAt(0).toLowerCase() + rest.slice(1);
        }
        text = `${prefix}${val} ${rest}`;
      } else {
        text = `${val} ${text}`;
      }
      changed = true;
    } else if (edit.op === "INSERT_END") {
      const m = text.match(/^([\s\S]*?)([.;]?)$/);
      if (m) {
        const sep = isPunctuationStart(val) ? "" : " ";
        text = `${m[1]}${sep}${val}${m[2]}`;
      } else {
        text = `${text} ${val}`;
      }
      changed = true;
    } else if (edit.op === "INSERT_BEFORE" && edit.anchor) {
      const idx = text.indexOf(edit.anchor);
      if (idx !== -1) {
        const before = text.slice(0, idx);
        const after = text.slice(idx);
        const needsTrailingSpace = !/\s$/.test(val) && !/^[,;.:?!)]/.test(after);
        text = `${before}${val}${needsTrailingSpace ? " " : ""}${after}`;
        changed = true;
      }
    } else if (edit.op === "INSERT_AFTER" && edit.anchor) {
      const idx = text.indexOf(edit.anchor);
      if (idx !== -1) {
        const splitAt = idx + edit.anchor.length;
        const before = text.slice(0, splitAt);
        const after = text.slice(splitAt);
        const needsLeadingSpace = !isPunctuationStart(val) && !/\s$/.test(before);
        const needsTrailingSpace = after.length > 0 && !/^\s/.test(after) && !/^[,;.:?!)]/.test(after);
        text = `${before}${needsLeadingSpace ? " " : ""}${val}${needsTrailingSpace ? " " : ""}${after}`;
        changed = true;
      }
    } else if (edit.op === "REPLACE" && edit.anchor) {
      let targetIdx = text.indexOf(edit.anchor);
      if (edit.contextAnchor) {
        const ctxIdx = text.indexOf(edit.contextAnchor);
        if (ctxIdx !== -1) {
          if (edit.contextPos === "BEFORE") {
            const sub = text.slice(0, ctxIdx);
            const lastIdx = sub.lastIndexOf(edit.anchor);
            if (lastIdx !== -1) targetIdx = lastIdx;
          } else {
            const subIdx = text.indexOf(edit.anchor, ctxIdx + edit.contextAnchor.length);
            if (subIdx !== -1) targetIdx = subIdx;
          }
        }
      }
      if (targetIdx !== -1) {
        text = `${text.slice(0, targetIdx)}${val}${text.slice(targetIdx + edit.anchor.length)}`;
        changed = true;
      }
    } else if (edit.op === "DELETE" && val) {
      let targetIdx = text.indexOf(val);
      if (edit.contextAnchor) {
        const ctxIdx = text.indexOf(edit.contextAnchor);
        if (ctxIdx !== -1) {
          if (edit.contextPos === "BEFORE") {
            const sub = text.slice(0, ctxIdx);
            const lastIdx = sub.lastIndexOf(val);
            if (lastIdx !== -1) targetIdx = lastIdx;
          } else {
            const subIdx = text.indexOf(val, ctxIdx + edit.contextAnchor.length);
            if (subIdx !== -1) targetIdx = subIdx;
          }
        }
      }
      if (targetIdx !== -1) {
        const before = text.slice(0, targetIdx).replace(/ +$/, "");
        const after = text.slice(targetIdx + val.length).replace(/^ +/, "");
        const joinSpace = before.length > 0 && after.length > 0 && !/^[,;.:?!)]/.test(after) ? " " : "";
        text = `${before}${joinSpace}${after}`;
        changed = true;
      }
    }
  }

  return { updatedText: text.replace(/  +/g, " ").trim(), changed };
}

function applyPointPatchToClauseContent(
  clauseContent: string,
  action: "MODIFIED" | "ADDED" | "ABOLISHED",
  pointLetter: string,
  newPointContent: string,
  afterPointLetter?: string | null
): { updatedContent: string; matched: boolean } {
  const targetLetter = pointLetter.trim().toLowerCase();
  const afterLetter = afterPointLetter?.trim().toLowerCase() ?? null;
  const lines = clauseContent.split("\n");
  const pointStartRegex = /^([a-zđ])\)\s+/i;

  const introLines: string[] = [];
  const points: Array<{ letter: string; lines: string[] }> = [];

  for (const line of lines) {
    const m = line.match(pointStartRegex);
    if (m) {
      points.push({ letter: m[1].toLowerCase(), lines: [line] });
    } else if (points.length === 0) {
      introLines.push(line);
    } else {
      points[points.length - 1].lines.push(line);
    }
  }

  if (points.length === 0) {
    return { updatedContent: clauseContent, matched: false };
  }

  const normalizePointBody = (text: string): string[] => {
    const trimmed = text.trim();
    if (!trimmed) return [];
    const prefixed = new RegExp(`^${targetLetter}\\)\\s*`, "i").test(trimmed)
      ? trimmed
      : `${targetLetter}) ${trimmed}`;
    return prefixed.split("\n");
  };

  let matched = false;
  if (action === "ABOLISHED") {
    const filtered = points.filter((p) => {
      if (p.letter === targetLetter) {
        matched = true;
        return false;
      }
      return true;
    });
    if (!matched) {
      return { updatedContent: clauseContent, matched: false };
    }
    const rebuilt = [...introLines, ...filtered.flatMap((p) => p.lines)].join("\n").trim();
    return { updatedContent: rebuilt, matched: true };
  }

  if (action === "MODIFIED") {
    const replacementLines = normalizePointBody(newPointContent);
    const updatedPoints = points.map((p) => {
      if (p.letter === targetLetter) {
        matched = true;
        return { letter: p.letter, lines: replacementLines };
      }
      return p;
    });
    if (!matched) {
      updatedPoints.push({ letter: targetLetter, lines: replacementLines });
    }
    const rebuilt = [...introLines, ...updatedPoints.flatMap((p) => p.lines)].join("\n").trim();
    return { updatedContent: rebuilt, matched: true };
  }

  // action === "ADDED"
  const newLines = normalizePointBody(newPointContent);
  const existingIdx = points.findIndex((p) => p.letter === targetLetter);
  if (existingIdx >= 0) {
    points[existingIdx] = { letter: targetLetter, lines: newLines };
    matched = true;
  } else if (afterLetter) {
    const afterIdx = points.findIndex((p) => p.letter === afterLetter);
    if (afterIdx >= 0) {
      points.splice(afterIdx + 1, 0, { letter: targetLetter, lines: newLines });
      matched = true;
    } else {
      points.push({ letter: targetLetter, lines: newLines });
      matched = true;
    }
  } else {
    points.push({ letter: targetLetter, lines: newLines });
    matched = true;
  }

  const rebuilt = [...introLines, ...points.flatMap((p) => p.lines)].join("\n").trim();
  return { updatedContent: rebuilt, matched };
}

async function applyAmendmentDocument(
  amendment: AmendmentDocument,
  collectionIds: Set<string>,
  refreshedTargetIds: Set<string>,
  options: { skipDocUpsert?: boolean; forceRefreshSource?: boolean } = {}
) {
  const unknownCollections = amendment.collections.filter((id) => !collectionIds.has(id));
  if (unknownCollections.length > 0) {
    throw new Error(`${amendment.id} references unknown collections: ${unknownCollections.join(", ")}`);
  }

  // Group patches by targetDocumentId (supports both 1-1 and 1-many omnibus amending laws)
  const patchesByTarget = new Map<string, AmendmentPatch[]>();
  for (const patch of amendment.patches) {
    const tId = patch.targetDocumentId || amendment.targetDocumentId;
    const list = patchesByTarget.get(tId) ?? [];
    list.push(patch);
    patchesByTarget.set(tId, list);
  }
  const allTargetIds = Array.from(
    new Set([
      ...(amendment.targetDocumentIds ?? []),
      ...patchesByTarget.keys(),
      ...(amendment.targetDocumentId ? [amendment.targetDocumentId] : []),
    ].filter(Boolean))
  );

  const pool = getDbPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const targetTitles = new Map<string, string>();
    const existingTargetIds: string[] = [];
    for (const targetId of allTargetIds) {
      const targetCheck = await client.query<{ id: string; title: string }>(
        "SELECT id, title FROM legal_documents WHERE id = $1 FOR SHARE;",
        [targetId]
      );
      if (targetCheck.rows.length === 0) {
        if (options.skipDocUpsert || targetId !== amendment.targetDocumentId) {
          console.warn(
            `Skipping patches from ${amendment.id} -> ${targetId} (target not yet indexed in legal_documents).`
          );
          continue;
        }
        throw new Error(
          `Amendment ${amendment.id} targets ${targetId}, which is not yet indexed in legal_documents.`
        );
      }
      existingTargetIds.push(targetId);
      targetTitles.set(targetId, targetCheck.rows[0].title);
    }

    const existing = await client.query<{ source_hash: string | null }>(
      "SELECT source_hash FROM legal_documents WHERE id = $1 FOR UPDATE;",
      [amendment.id]
    );
    const sourceHashChanged = Boolean(options.forceRefreshSource) || existing.rows[0]?.source_hash !== amendment.sourceHash;
    const anyTargetRefreshed = existingTargetIds.some((id) => refreshedTargetIds.has(id));
    const needsAnyRefresh = existingTargetIds.length > 0 && (sourceHashChanged || anyTargetRefreshed);

    if (!options.skipDocUpsert) {
      await client.query(
        `INSERT INTO legal_documents
           (id, title, code_number, document_type, issuing_authority, issued_date,
            effective_date, status, official_source_url, source_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           code_number = EXCLUDED.code_number,
           document_type = EXCLUDED.document_type,
           issuing_authority = EXCLUDED.issuing_authority,
           issued_date = EXCLUDED.issued_date,
           effective_date = EXCLUDED.effective_date,
           status = EXCLUDED.status,
           official_source_url = EXCLUDED.official_source_url,
           source_hash = EXCLUDED.source_hash,
           updated_at = NOW();`,
        [
          amendment.id,
          amendment.title,
          amendment.codeNumber,
          amendment.documentType,
          amendment.issuingAuthority,
          amendment.issuedDate,
          amendment.effectiveDate,
          amendment.status,
          amendment.officialSourceUrl,
          amendment.sourceHash,
        ]
      );

      await client.query("DELETE FROM legal_collection_documents WHERE document_id = $1;", [amendment.id]);
      for (const collectionId of amendment.collections) {
        await client.query(
          `INSERT INTO legal_collection_documents (collection_id, document_id)
           VALUES ($1, $2) ON CONFLICT DO NOTHING;`,
          [collectionId, amendment.id]
        );
      }

      if (sourceHashChanged) {
        await client.query("DELETE FROM legal_chunks WHERE document_id = $1;", [amendment.id]);
        const transitionalChunks = Array.isArray(amendment.chunks) ? amendment.chunks : [];
        for (const chunk of transitionalChunks) {
          const embedding = await embeddingService.generateEmbedding(
            `${chunk.contextPrefix}\n${chunk.content}`,
            { requireProvider: true }
          );
          const vector = `[${embedding.join(",")}]`;
          await client.query(
            `INSERT INTO legal_chunks
               (document_id, article_number, article_title, clause_number, point_letter, sort_order, is_latest,
                effective_from, amendment_action, content, context_prefix, embedding)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, 'ORIGINAL', $8, $9, $10::vector);`,
            [
              amendment.id,
              chunk.articleNumber,
              chunk.articleTitle ?? null,
              chunk.clauseNumber ?? null,
              null,
              chunk.sortOrder ?? 0,
              amendment.effectiveDate,
              chunk.content,
              chunk.contextPrefix,
              vector,
            ]
          );
        }
      }
    }

    await client.query("DELETE FROM legal_document_relations WHERE source_doc_id = $1;", [amendment.id]);
    for (const targetId of existingTargetIds) {
      await client.query(
        `INSERT INTO legal_document_relations (source_doc_id, target_doc_id, relation_type, effective_date, note)
         VALUES ($1, $2, 'AMENDS', $3, $4);`,
        [amendment.id, targetId, amendment.effectiveDate, amendment.title]
      );
    }

    let appliedPatches = 0;
    const updatedTargetIds: string[] = [];

    for (const [targetId, targetPatches] of patchesByTarget.entries()) {
      if (!targetTitles.has(targetId)) continue;
      const shouldRefreshTarget = sourceHashChanged || refreshedTargetIds.has(targetId);
      if (!shouldRefreshTarget) continue;

      updatedTargetIds.push(targetId);
      const targetTitle = targetTitles.get(targetId) ?? amendment.targetDocumentTitle ?? targetId;

      // Idempotency: revert previous chunks created or deactivated by this amending code on this target
      await client.query(
        `DELETE FROM legal_chunks
         WHERE document_id = $1 AND amended_by_doc_code = $2 AND is_latest = TRUE AND amendment_action IN ('MODIFIED', 'ADDED');`,
        [targetId, amendment.codeNumber]
      );
      await client.query(
        `UPDATE legal_chunks
         SET is_latest = TRUE,
             effective_to = NULL,
             amendment_action = 'ORIGINAL',
             amended_by_doc_code = NULL,
             amendment_note = NULL
         WHERE document_id = $1 AND amended_by_doc_code = $2 AND is_latest = FALSE;`,
        [targetId, amendment.codeNumber]
      );

      for (const patch of targetPatches) {
        const effectiveFrom = patch.effectiveFrom || amendment.effectiveDate;
        const amendedByCode = patch.amendedByDocCode || amendment.codeNumber;

        const baseArticleRes = await client.query<{ article_title: string | null; context_prefix: string }>(
          `SELECT article_title, context_prefix
           FROM legal_chunks
           WHERE document_id = $1 AND article_number = $2
           ORDER BY sort_order ASC NULLS FIRST
           LIMIT 1;`,
          [targetId, patch.articleNumber]
        );
        const baseArticleTitle = baseArticleRes.rows[0]?.article_title ?? `Điều ${patch.articleNumber}`;
        const rawBasePrefix = baseArticleRes.rows[0]?.context_prefix ?? `[VĂN BẢN: ${targetTitle} | ĐIỀU: ${patch.articleNumber} - ${baseArticleTitle}]`;
        const cleanArticlePrefix = rawBasePrefix.replace(/\s*\|\s*KHOẢN:.*$/, "");

        if (patch.textEdits && patch.textEdits.length > 0) {
          const chunkRes = await client.query<{
            id: string;
            clause_number: string | null;
            sort_order: number;
            content: string;
            amendment_action: string | null;
            amended_by_doc_code: string | null;
            amendment_note: string | null;
          }>(
            `SELECT id, clause_number, sort_order, content, amendment_action, amended_by_doc_code, amendment_note
             FROM legal_chunks
             WHERE document_id = $1
               AND article_number = $2
               AND ($3::text IS NULL OR clause_number = $3)
               AND point_letter IS NULL
               AND is_latest = TRUE
             ORDER BY sort_order ASC NULLS FIRST, created_at DESC;`,
            [targetId, patch.articleNumber, patch.clauseNumber ?? null]
          );

          for (const targetRow of chunkRes.rows) {
            let nextContent = targetRow.content;
            let didChange = false;

            if (patch.pointLetter) {
              const lines = targetRow.content.split("\n");
              const ptRegex = new RegExp(`^${patch.pointLetter}\\)\\s+`, "i");
              const anyPtRegex = /^[a-zđ]\)\s+/i;
              const startIdx = lines.findIndex((l) => ptRegex.test(l));
              if (startIdx !== -1) {
                let endIdx = startIdx + 1;
                while (endIdx < lines.length && !anyPtRegex.test(lines[endIdx])) {
                  endIdx++;
                }
                const ptBlock = lines.slice(startIdx, endIdx).join("\n");
                const { updatedText, changed } = applyInlineTextEdits(ptBlock, patch.textEdits);
                if (changed) {
                  lines.splice(startIdx, endIdx - startIdx, ...updatedText.split("\n"));
                  nextContent = lines.join("\n").trim();
                  didChange = true;
                }
              }
            } else {
              const { updatedText, changed } = applyInlineTextEdits(targetRow.content, patch.textEdits);
              if (changed) {
                nextContent = updatedText;
                didChange = true;
              }
            }

            if (!didChange) continue;

            const editContextParts = [cleanArticlePrefix];
            if (targetRow.clause_number) editContextParts.push(`KHOẢN: ${targetRow.clause_number}`);
            const editContextPrefix = `${editContextParts.join(" | ")} (Sửa đổi từ/cụm từ bởi ${amendedByCode})`;
            const editEmbedding = await embeddingService.generateEmbedding(
              `${editContextPrefix}\n${nextContent}`,
              { requireProvider: true }
            );
            const editVector = `[${editEmbedding.join(",")}]`;
            const mergedNote =
              targetRow.amended_by_doc_code === amendedByCode &&
              targetRow.amendment_note &&
              patch.rawInstruction &&
              !targetRow.amendment_note.includes(patch.rawInstruction)
                ? `${targetRow.amendment_note}; ${patch.rawInstruction}`
                : (patch.rawInstruction ?? targetRow.amendment_note ?? null);

            if (
              targetRow.amended_by_doc_code === amendedByCode &&
              targetRow.amendment_action === "MODIFIED"
            ) {
              await client.query(
                `UPDATE legal_chunks
                 SET content = $1, amendment_note = $2, context_prefix = $3, embedding = $4::vector
                 WHERE id = $5;`,
                [nextContent, mergedNote, editContextPrefix, editVector, targetRow.id]
              );
            } else {
              await client.query(
                `UPDATE legal_chunks
                 SET is_latest = FALSE, effective_to = $1, amended_by_doc_code = $2
                 WHERE id = $3;`,
                [effectiveFrom, amendedByCode, targetRow.id]
              );
              await client.query(
                `INSERT INTO legal_chunks
                   (document_id, article_number, article_title, clause_number, point_letter, sort_order, is_latest,
                    effective_from, effective_to, amendment_action, amended_by_doc_code, amendment_note,
                    content, context_prefix, embedding)
                 VALUES ($1, $2, $3, $4, NULL, $5, TRUE, $6, NULL, 'MODIFIED', $7, $8, $9, $10, $11::vector);`,
                [
                  targetId,
                  patch.articleNumber,
                  baseArticleTitle,
                  targetRow.clause_number,
                  targetRow.sort_order ?? patch.sortOrder ?? 0,
                  effectiveFrom,
                  amendedByCode,
                  mergedNote,
                  nextContent,
                  editContextPrefix,
                  editVector,
                ]
              );
            }
          }
          appliedPatches++;
          continue;
        }

        if (patch.targetScope === "POINT" && patch.clauseNumber && patch.pointLetter) {
          const parentClauseRes = await client.query<{
            id: string;
            sort_order: number;
            content: string;
            amendment_action: string | null;
            amended_by_doc_code: string | null;
            amendment_note: string | null;
          }>(
            `SELECT id, sort_order, content, amendment_action, amended_by_doc_code, amendment_note
             FROM legal_chunks
             WHERE document_id = $1
               AND article_number = $2
               AND clause_number = $3
               AND point_letter IS NULL
               AND is_latest = TRUE
             ORDER BY created_at DESC
             LIMIT 1;`,
            [targetId, patch.articleNumber, patch.clauseNumber]
          );

          if (parentClauseRes.rows.length > 0) {
            const parent = parentClauseRes.rows[0];
            const { updatedContent, matched } = applyPointPatchToClauseContent(
              parent.content,
              patch.action,
              patch.pointLetter,
              patch.content ?? "",
              patch.afterPointLetter
            );

            if (matched || patch.action !== "ABOLISHED") {
              const pointContextPrefix = `${cleanArticlePrefix} | KHOẢN: ${patch.clauseNumber} (Cập nhật điểm ${patch.pointLetter} bởi ${amendedByCode})`;
              const pointEmbedding = await embeddingService.generateEmbedding(
                `${pointContextPrefix}\n${updatedContent}`,
                { requireProvider: true }
              );
              const pointVector = `[${pointEmbedding.join(",")}]`;
              const mergedNote =
                parent.amended_by_doc_code === amendedByCode &&
                parent.amendment_note &&
                patch.rawInstruction &&
                !parent.amendment_note.includes(patch.rawInstruction)
                  ? `${parent.amendment_note}; ${patch.rawInstruction}`
                  : (patch.rawInstruction ?? parent.amendment_note ?? null);

              if (
                parent.amended_by_doc_code === amendedByCode &&
                parent.amendment_action === "MODIFIED"
              ) {
                await client.query(
                  `UPDATE legal_chunks
                   SET content = $1, amendment_note = $2, context_prefix = $3, embedding = $4::vector
                   WHERE id = $5;`,
                  [updatedContent, mergedNote, pointContextPrefix, pointVector, parent.id]
                );
              } else {
                await client.query(
                  `UPDATE legal_chunks
                   SET is_latest = FALSE, effective_to = $1, amended_by_doc_code = $2
                   WHERE id = $3;`,
                  [effectiveFrom, amendedByCode, parent.id]
                );
                await client.query(
                  `INSERT INTO legal_chunks
                     (document_id, article_number, article_title, clause_number, point_letter, sort_order, is_latest,
                      effective_from, effective_to, amendment_action, amended_by_doc_code, amendment_note,
                      content, context_prefix, embedding)
                   VALUES ($1, $2, $3, $4, NULL, $5, TRUE, $6, NULL, 'MODIFIED', $7, $8, $9, $10, $11::vector);`,
                  [
                    targetId,
                    patch.articleNumber,
                    baseArticleTitle,
                    patch.clauseNumber,
                    parent.sort_order ?? patch.sortOrder ?? 0,
                    effectiveFrom,
                    amendedByCode,
                    mergedNote,
                    updatedContent,
                    pointContextPrefix,
                    pointVector,
                  ]
                );
              }
              appliedPatches++;
              continue;
            }
          }
          if (patch.action === "ABOLISHED") {
            appliedPatches++;
            continue;
          }
        }

        if (patch.action === "ABOLISHED") {
          if (patch.targetScope === "SECTION" && patch.sectionCode) {
            const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const sectionRegex = `\\| MỤC: ${escapeRegex(patch.sectionCode)}(\\s|-|\\]|$)`;
            const chapterRegex = patch.chapterCode
              ? `\\| CHƯƠNG: ${escapeRegex(patch.chapterCode)}(\\s|-|\\||\\]|$)`
              : null;
            await client.query(
              `UPDATE legal_chunks
               SET is_latest = FALSE, effective_to = $1, amendment_action = 'ABOLISHED',
                   amended_by_doc_code = $2, amendment_note = $3
               WHERE document_id = $4
                 AND is_latest = TRUE
                 AND (effective_from IS NULL OR effective_from <= $1::date)
                 AND context_prefix ~* $5
                 AND ($6::text IS NULL OR context_prefix ~* $6);`,
              [effectiveFrom, amendedByCode, patch.rawInstruction ?? null, targetId, sectionRegex, chapterRegex]
            );
          } else if (patch.targetScope === "CHAPTER" && patch.chapterCode) {
            const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const chapterRegex = `\\| CHƯƠNG: ${escapeRegex(patch.chapterCode)}(\\s|-|\\||\\]|$)`;
            await client.query(
              `UPDATE legal_chunks
               SET is_latest = FALSE, effective_to = $1, amendment_action = 'ABOLISHED',
                   amended_by_doc_code = $2, amendment_note = $3
               WHERE document_id = $4
                 AND is_latest = TRUE
                 AND (effective_from IS NULL OR effective_from <= $1::date)
                 AND context_prefix ~* $5;`,
              [effectiveFrom, amendedByCode, patch.rawInstruction ?? null, targetId, chapterRegex]
            );
          } else if (patch.targetScope === "ARTICLE") {
            await client.query(
              `UPDATE legal_chunks
               SET is_latest = FALSE, effective_to = $1, amendment_action = 'ABOLISHED',
                   amended_by_doc_code = $2, amendment_note = $3
               WHERE document_id = $4
                 AND article_number = $5
                 AND is_latest = TRUE
                 AND (effective_from IS NULL OR effective_from <= $1::date);`,
              [effectiveFrom, amendedByCode, patch.rawInstruction ?? null, targetId, patch.articleNumber]
            );
          } else if (patch.targetScope === "CLAUSE" && patch.clauseNumber) {
            await client.query(
              `UPDATE legal_chunks
               SET is_latest = FALSE, effective_to = $1, amendment_action = 'ABOLISHED',
                   amended_by_doc_code = $2, amendment_note = $3
               WHERE document_id = $4
                 AND article_number = $5
                 AND clause_number = $6
                 AND is_latest = TRUE
                 AND (effective_from IS NULL OR effective_from <= $1::date);`,
              [
                effectiveFrom,
                amendedByCode,
                patch.rawInstruction ?? null,
                targetId,
                patch.articleNumber,
                patch.clauseNumber,
              ]
            );
          }
          appliedPatches++;
          continue;
        }

        if (!patch.content?.trim()) {
          continue;
        }

        // Kiểm tra xem trong DB đã có phiên bản mới hơn (effective_from > effectiveFrom) đang active chưa
        const newerCheck = await client.query<{ effective_from: string }>(
          `SELECT effective_from::text
           FROM legal_chunks
           WHERE document_id = $1
             AND article_number = $2
             AND ($3::text IS NULL OR clause_number = $3)
             AND is_latest = TRUE
             AND effective_from IS NOT NULL
             AND effective_from > $4::date
           ORDER BY effective_from ASC
           LIMIT 1;`,
          [
            targetId,
            patch.articleNumber,
            patch.targetScope === "ARTICLE" ? null : (patch.clauseNumber ?? null),
            effectiveFrom,
          ]
        );
        const hasNewerVersion = newerCheck.rows.length > 0;
        const patchIsLatest = !hasNewerVersion;
        const patchEffectiveTo = hasNewerVersion ? newerCheck.rows[0].effective_from : null;

        if (patch.action === "MODIFIED" && !hasNewerVersion) {
          if (patch.targetScope === "ARTICLE") {
            await client.query(
              `UPDATE legal_chunks
               SET is_latest = FALSE, effective_to = $1, amended_by_doc_code = $2
               WHERE document_id = $3
                 AND article_number = $4
                 AND is_latest = TRUE
                 AND (effective_from IS NULL OR effective_from <= $1::date);`,
              [effectiveFrom, amendedByCode, targetId, patch.articleNumber]
            );
          } else if (patch.targetScope === "CLAUSE" && patch.clauseNumber) {
            await client.query(
              `UPDATE legal_chunks
               SET is_latest = FALSE, effective_to = $1, amended_by_doc_code = $2
               WHERE document_id = $3
                 AND article_number = $4
                 AND clause_number = $5
                 AND is_latest = TRUE
                 AND (effective_from IS NULL OR effective_from <= $1::date);`,
              [
                effectiveFrom,
                amendedByCode,
                targetId,
                patch.articleNumber,
                patch.clauseNumber,
              ]
            );
          }
        }

        const addedArticleMatch =
          patch.action === "ADDED" && patch.targetScope === "ARTICLE"
            ? patch.content.trim().match(/^Điều\s+(\d+[a-zđ]+)\.\s+([^\n]+)/i)
            : null;
        const addedArticleCode =
          patch.action === "ADDED" && patch.targetScope === "ARTICLE"
            ? (patch.articleCode?.toLowerCase() || addedArticleMatch?.[1]?.toLowerCase() || null)
            : null;
        const addedArticleTitle =
          patch.action === "ADDED" && patch.targetScope === "ARTICLE"
            ? (patch.articleTitle || addedArticleMatch?.[2]?.trim() || null)
            : null;
        const effectiveArticleTitle =
          addedArticleCode && addedArticleTitle && addedArticleCode !== String(patch.articleNumber)
            ? `${addedArticleCode}. ${addedArticleTitle}`
            : (addedArticleTitle ?? baseArticleTitle);
        const effectiveArticlePrefix =
          addedArticleCode && addedArticleCode !== String(patch.articleNumber)
            ? `[VĂN BẢN: ${targetTitle} | ĐIỀU: ${addedArticleCode} - ${addedArticleTitle ?? baseArticleTitle}]`
            : cleanArticlePrefix;

        const contextParts = [effectiveArticlePrefix];
        if (patch.clauseNumber) contextParts.push(`KHOẢN: ${patch.clauseNumber}`);
        if (patch.pointLetter) contextParts.push(`ĐIỂM: ${patch.pointLetter}`);
        const patchContextPrefix = `${contextParts.join(" | ")} (${patch.action === "ADDED" ? "Bổ sung" : "Sửa đổi"} bởi ${amendedByCode})`;

        const embedding = await embeddingService.generateEmbedding(
          `${patchContextPrefix}\n${patch.content}`,
          { requireProvider: true }
        );
        const vector = `[${embedding.join(",")}]`;

        await client.query(
          `INSERT INTO legal_chunks
             (document_id, article_number, article_title, clause_number, point_letter, sort_order, is_latest,
              effective_from, effective_to, amendment_action, amended_by_doc_code, amendment_note,
              content, context_prefix, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::vector);`,
          [
            targetId,
            patch.articleNumber,
            effectiveArticleTitle,
            patch.clauseNumber ?? null,
            patch.pointLetter ?? null,
            patch.sortOrder ?? 0,
            patchIsLatest,
            effectiveFrom,
            patchEffectiveTo,
            patch.action,
            amendedByCode,
            patch.rawInstruction ?? null,
            patch.content,
            patchContextPrefix,
            vector,
          ]
        );
        appliedPatches++;
      }
    }

    await client.query("COMMIT");
    return { refreshed: needsAnyRefresh, patchCount: appliedPatches, updatedTargetIds };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function ingestParsedLaws() {
  const handoff = JSON.parse(await fs.readFile(handoffPath, "utf-8")) as IngestHandoff;
  if (handoff.configVersion !== 1 || !Array.isArray(handoff.collections) || !Array.isArray(handoff.lawIds)) {
    throw new Error("Invalid scripts/data/ingest-manifest.json handoff.");
  }
  const amendmentIds = Array.isArray(handoff.amendmentIds) ? handoff.amendmentIds : [];
  if (handoff.lawIds.length === 0 && amendmentIds.length === 0) {
    console.log("No configured law sources were parsed; database unchanged.");
    return;
  }

  const collectionIds = new Set(handoff.collections.map((collection) => collection.id));
  await upsertCollections(handoff.collections);

  let refreshedCount = 0;
  let unchangedCount = 0;
  let patchedCount = 0;
  const refreshedTargetIds = new Set<string>();
  const embeddedPatchDocs: Array<{ doc: LegalDocument; sourceRefreshed: boolean }> = [];
  try {
    for (const lawId of handoff.lawIds) {
      if (lawId.includes("/") || lawId.includes("\\") || lawId === "." || lawId === "..") {
        throw new Error(`Unsafe law id in ingest manifest: ${lawId}`);
      }
      const jsonPath = path.join(dataDirectory, `${lawId}.json`);
      const document = validateDocument(JSON.parse(await fs.readFile(jsonPath, "utf-8")), lawId);
      const result = await ingestDocument(document, collectionIds);
      if (result.refreshed) {
        refreshedCount++;
        refreshedTargetIds.add(document.id);
        console.log(
          `Ingested ${document.id}: ${result.chunkCount} chunks (${result.articleCount} articles, ${result.clauseCount} clauses) embedded.`
        );
      } else {
        unchangedCount++;
        console.log(`Updated metadata for ${document.id}; source unchanged, embeddings reused.`);
      }
      if (Array.isArray(document.embeddedPatches) && document.embeddedPatches.length > 0) {
        embeddedPatchDocs.push({ doc: document, sourceRefreshed: result.refreshed });
      }
    }

    // Apply embedded abolition/amendment patches auto-detected in standalone laws (ordered by effectiveDate)
    embeddedPatchDocs.sort((a, b) => a.doc.effectiveDate.localeCompare(b.doc.effectiveDate));
    for (const { doc, sourceRefreshed } of embeddedPatchDocs) {
      const embeddedPatches = doc.embeddedPatches ?? [];
      const targetIds = Array.from(
        new Set(embeddedPatches.map((p) => p.targetDocumentId).filter((id): id is string => Boolean(id)))
      );
      if (targetIds.length === 0) continue;
      const syntheticAmendment: AmendmentDocument = {
        id: doc.id,
        title: doc.title,
        codeNumber: doc.codeNumber,
        documentType: doc.documentType,
        issuingAuthority: doc.issuingAuthority,
        issuedDate: doc.issuedDate,
        effectiveDate: doc.effectiveDate,
        status: doc.status,
        officialSourceUrl: doc.officialSourceUrl,
        collections: doc.collections,
        sourceHash: doc.sourceHash,
        isAmendment: true,
        targetDocumentId: targetIds[0],
        targetDocumentIds: targetIds,
        patches: embeddedPatches,
      };
      const result = await applyAmendmentDocument(syntheticAmendment, collectionIds, refreshedTargetIds, {
        skipDocUpsert: true,
        forceRefreshSource: sourceRefreshed,
      });
      if (result.refreshed) {
        patchedCount++;
        for (const tId of result.updatedTargetIds) {
          refreshedTargetIds.add(tId);
        }
        console.log(
          `Applied embedded patches from ${doc.id} -> [${result.updatedTargetIds.join(", ")}]: ${result.patchCount} patch(es).`
        );
      }
    }

    for (const amendId of amendmentIds) {
      if (amendId.includes("/") || amendId.includes("\\") || amendId === "." || amendId === "..") {
        throw new Error(`Unsafe amendment id in ingest manifest: ${amendId}`);
      }
      const jsonPath = path.join(dataDirectory, `${amendId}.json`);
      const amendment = validateAmendmentDocument(JSON.parse(await fs.readFile(jsonPath, "utf-8")), amendId);
      const result = await applyAmendmentDocument(amendment, collectionIds, refreshedTargetIds);
      if (result.refreshed) {
        patchedCount++;
        for (const tId of result.updatedTargetIds) {
          refreshedTargetIds.add(tId);
        }
        console.log(
          `Applied amendment ${amendment.id} -> [${result.updatedTargetIds.join(", ")}]: ${result.patchCount} patch(es).`
        );
      } else {
        unchangedCount++;
        console.log(`Amendment ${amendment.id} unchanged; patches reused.`);
      }
    }

    console.log(
      `Ingest complete: ${refreshedCount} document(s) indexed, ${patchedCount} amendment(s) applied, ${unchangedCount} unchanged.`
    );
    await syncIngestedLawsToGoogleSheet();
  } finally {
    await getDbPool().end();
  }
}

if (import.meta.main) {
  ingestParsedLaws().catch((error) => {
    console.error("RAG ingestion failed:", error);
    process.exitCode = 1;
  });
}
