import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getDbPool, syncIngestedLawsToGoogleSheet } from "@legal-mind/db";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = path.resolve(currentDir, "../../../../..");
const MANIFEST_MANAGER_PATH = path.join(REPOSITORY_ROOT, "scripts", "manifest_manager.py");
const SOURCES_DIR = path.join(REPOSITORY_ROOT, "scripts", "data", "sources");

export interface ManifestCollection {
  id: string;
  name: string;
  description?: string;
}

export interface ManifestSource {
  path: string;
  part?: number;
}

export interface AmendsTarget {
  targetId: string;
  match?: string;
  article?: number;
}

export interface ManifestLaw {
  id: string;
  title: string;
  code: string;
  type: "BO_LUAT" | "LUAT" | "NGHI_DINH" | "THONG_TU" | "AN_LE";
  authority: "QUOC_HOI" | "CHINH_PHU" | "TOA_AN_TOI_CAO" | "BO_TU_PHAP";
  issuedDate: string;
  effectiveDate: string;
  status: "ACTIVE" | "EXPIRED" | "AMENDED";
  officialUrl: string;
  collections: string[];
  amends?: string | AmendsTarget[];
  sources: ManifestSource[];
}

export interface ManifestData {
  configVersion: number;
  defaults?: Record<string, string>;
  collections: ManifestCollection[];
  laws: ManifestLaw[];
}

export type IngestStep = "idle" | "parsing" | "migrating" | "ingesting" | "completed" | "failed";

export interface IngestJobState {
  id: string | null;
  status: "idle" | "running" | "success" | "error";
  step: IngestStep;
  targetLawId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  logs: string[];
}

let currentIngestJob: IngestJobState = {
  id: null,
  status: "idle",
  step: "idle",
  targetLawId: null,
  startedAt: null,
  finishedAt: null,
  error: null,
  logs: [],
};

function resolvePythonPath(): string {
  const candidates = [
    process.env.RAG_PYTHON,
    path.join(REPOSITORY_ROOT, ".venv", "bin", "python"),
    "python3",
  ].filter(Boolean) as string[];

  const found = candidates.find((candidate) => {
    if (candidate.includes(path.sep) && !existsSync(candidate)) return false;
    const res = spawnSync(candidate, ["-c", "import yaml, docx, pdfplumber"], {
      cwd: REPOSITORY_ROOT,
      stdio: "ignore",
    });
    return res.status === 0;
  });

  if (!found) {
    throw new Error(
      "Thiếu Python parser dependencies (PyYAML, python-docx, pdfplumber). Vui lòng cài đặt: python3 -m pip install -r scripts/requirements.txt"
    );
  }
  return found;
}

function runManifestManager(args: string[]): unknown {
  const pythonPath = resolvePythonPath();
  const result = spawnSync(pythonPath, [MANIFEST_MANAGER_PATH, ...args], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf-8",
  });

  if (result.status !== 0) {
    let errMsg = result.stderr?.trim() || result.stdout?.trim() || "Manifest manager failed";
    try {
      const parsed = JSON.parse(errMsg);
      if (parsed?.error) errMsg = parsed.error;
    } catch {
      // keep raw message
    }
    throw new Error(errMsg);
  }

  return JSON.parse(result.stdout);
}

export function getManifest(): ManifestData {
  return runManifestManager(["get"]) as ManifestData;
}

export function upsertManifestLaw(law: ManifestLaw): ManifestLaw {
  const res = runManifestManager(["upsert-law", "--payload", JSON.stringify(law)]) as {
    ok: boolean;
    law: ManifestLaw;
  };
  return res.law;
}

export function deleteManifestLaw(lawId: string): void {
  runManifestManager(["delete-law", "--id", lawId]);
}

export function upsertManifestCollection(collection: ManifestCollection): ManifestCollection {
  const res = runManifestManager([
    "upsert-collection",
    "--payload",
    JSON.stringify(collection),
  ]) as { ok: boolean; collection: ManifestCollection };
  return res.collection;
}

export function slugifyLawId(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export async function saveUploadedSources(
  lawId: string,
  files: File[],
  startingPart = 1
): Promise<ManifestSource[]> {
  await fs.mkdir(SOURCES_DIR, { recursive: true });
  const saved: ManifestSource[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const ext = path.extname(file.name).toLowerCase();
    if (ext !== ".docx" && ext !== ".pdf" && ext !== ".doc") {
      throw new Error(
        `Định dạng file "${file.name}" không được hỗ trợ (${ext || "không rõ"}). Chỉ hỗ trợ .doc, .docx và .pdf.`
      );
    }

    const safeBase = path
      .basename(file.name, ext)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40);

    const safeLawId = lawId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const partNumber = startingPart + i;
    const rawBase = safeBase || safeLawId || "doc";
    const finalExt = ext === ".doc" ? ".docx" : ext;

    let candidateBase = rawBase;
    let suffix = 2;
    while (
      existsSync(path.join(SOURCES_DIR, `${candidateBase}${ext}`)) ||
      existsSync(path.join(SOURCES_DIR, `${candidateBase}${finalExt}`))
    ) {
      candidateBase = `${rawBase}_${suffix}`;
      suffix++;
    }

    let targetAbsPath = path.join(SOURCES_DIR, `${candidateBase}${ext}`);
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(targetAbsPath, buffer);

    if (ext === ".doc") {
      const convert = spawnSync(
        "soffice",
        ["--headless", "--convert-to", "docx", "--outdir", SOURCES_DIR, targetAbsPath],
        { cwd: REPOSITORY_ROOT, encoding: "utf-8" }
      );
      const convertedAbsPath = path.join(SOURCES_DIR, `${candidateBase}.docx`);
      if (convert.status !== 0 || !existsSync(convertedAbsPath)) {
        await fs.unlink(targetAbsPath).catch(() => {});
        throw new Error(
          `Không thể chuyển đổi file .doc "${file.name}" sang .docx (cần LibreOffice / soffice). Vui lòng lưu file dưới dạng .docx rồi tải lại.`
        );
      }
      await fs.unlink(targetAbsPath).catch(() => {});
      targetAbsPath = convertedAbsPath;
    }

    const relPath = path.relative(REPOSITORY_ROOT, targetAbsPath).replace(/\\/g, "/");
    saved.push(
      files.length > 1 || startingPart > 1
        ? { path: relPath, part: partNumber }
        : { path: relPath }
    );
  }

  return saved;
}

export interface AmendmentTargetDetail {
  targetId: string;
  targetTitle: string;
  modifiedCount: number;
  addedCount: number;
  abolishedCount: number;
  totalCount: number;
}

export interface AmendedBySourceDetail {
  sourceId: string | null;
  sourceCode: string;
  sourceTitle: string;
  modifiedCount: number;
  addedCount: number;
  abolishedCount: number;
  totalCount: number;
}

export interface PendingAmendmentDetail {
  targetId?: string;
  lawName: string;
  patchCount: number;
  reason: "NOT_IN_CONFIG" | "NOT_INGESTED";
}

export interface AdminOverviewQuery {
  page?: number;
  pageSize?: number;
  q?: string;
  filter?: string;
  collection?: string;
}

export async function getAdminOverview(options: AdminOverviewQuery = {}) {
  const manifest = getManifest();

  let dbConnected = true;
  let dbError: string | null = null;
  const dbDocsMap = new Map<
    string,
    {
      chunkCount: number;
      latestChunkCount: number;
      articleCount: number;
      clauseCount: number;
      patchCount: number;
      amendedTargets: string[];
      status: string;
      updatedAt: string;
      sourceHash: string | null;
    }
  >();

  const appliedTargetsByCode = new Map<string, AmendmentTargetDetail[]>();
  const amendedByTargetId = new Map<string, AmendedBySourceDetail[]>();

  try {
    const pool = getDbPool();
    const res = await pool.query<{
      id: string;
      status: string;
      updated_at: Date;
      source_hash: string | null;
      chunk_count: string;
      latest_chunk_count: string;
      article_count: string;
      clause_count: string;
      patch_count: string;
      amended_targets: string[] | null;
    }>(`
      SELECT
        d.id,
        d.status,
        d.updated_at,
        d.source_hash,
        COUNT(c.id)::text AS chunk_count,
        COUNT(c.id) FILTER (WHERE c.is_latest = TRUE)::text AS latest_chunk_count,
        COUNT(DISTINCT c.article_number) FILTER (WHERE c.is_latest = TRUE)::text AS article_count,
        COUNT(c.id) FILTER (WHERE c.is_latest = TRUE AND c.clause_number IS NOT NULL)::text AS clause_count,
        (
          SELECT COUNT(*)::text
          FROM legal_chunks pc
          WHERE pc.amended_by_doc_code = d.code_number
            AND (pc.is_latest = TRUE OR pc.amendment_action = 'ABOLISHED')
        ) AS patch_count,
        (
          SELECT ARRAY_AGG(DISTINCT r.target_doc_id)
          FROM legal_document_relations r
          WHERE r.source_doc_id = d.id AND r.relation_type = 'AMENDS'
        ) AS amended_targets
      FROM legal_documents d
      LEFT JOIN legal_chunks c ON c.document_id = d.id
      GROUP BY d.id, d.code_number, d.status, d.updated_at, d.source_hash;
    `);

    for (const row of res.rows) {
      dbDocsMap.set(row.id, {
        chunkCount: Number(row.chunk_count) || 0,
        latestChunkCount: Number(row.latest_chunk_count) || 0,
        articleCount: Number(row.article_count) || 0,
        clauseCount: Number(row.clause_count) || 0,
        patchCount: Number(row.patch_count) || 0,
        amendedTargets: Array.isArray(row.amended_targets) ? row.amended_targets.filter(Boolean) : [],
        status: row.status,
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
        sourceHash: row.source_hash,
      });
    }

    const patchStatsRes = await pool.query<{
      target_id: string;
      target_title: string;
      source_code: string;
      source_id: string | null;
      source_title: string | null;
      modified_count: string;
      added_count: string;
      abolished_count: string;
    }>(`
      SELECT
        c.document_id AS target_id,
        td.title AS target_title,
        c.amended_by_doc_code AS source_code,
        sd.id AS source_id,
        sd.title AS source_title,
        COUNT(*) FILTER (WHERE c.amendment_action = 'MODIFIED' AND c.is_latest = TRUE)::text AS modified_count,
        COUNT(*) FILTER (WHERE c.amendment_action = 'ADDED' AND c.is_latest = TRUE)::text AS added_count,
        COUNT(*) FILTER (WHERE c.amendment_action = 'ABOLISHED')::text AS abolished_count
      FROM legal_chunks c
      JOIN legal_documents td ON td.id = c.document_id
      LEFT JOIN LATERAL (
        SELECT id, title FROM legal_documents WHERE code_number = c.amended_by_doc_code LIMIT 1
      ) sd ON TRUE
      WHERE c.amended_by_doc_code IS NOT NULL
        AND (c.is_latest = TRUE OR c.amendment_action = 'ABOLISHED')
      GROUP BY c.document_id, td.title, c.amended_by_doc_code, sd.id, sd.title;
    `);

    for (const r of patchStatsRes.rows) {
      const modifiedCount = Number(r.modified_count) || 0;
      const addedCount = Number(r.added_count) || 0;
      const abolishedCount = Number(r.abolished_count) || 0;
      const totalCount = modifiedCount + addedCount + abolishedCount;
      if (totalCount === 0) continue;

      const targetsList = appliedTargetsByCode.get(r.source_code) ?? [];
      targetsList.push({
        targetId: r.target_id,
        targetTitle: r.target_title,
        modifiedCount,
        addedCount,
        abolishedCount,
        totalCount,
      });
      appliedTargetsByCode.set(r.source_code, targetsList);

      const sourcesList = amendedByTargetId.get(r.target_id) ?? [];
      sourcesList.push({
        sourceId: r.source_id,
        sourceCode: r.source_code,
        sourceTitle: r.source_title ?? r.source_code,
        modifiedCount,
        addedCount,
        abolishedCount,
        totalCount,
      });
      amendedByTargetId.set(r.target_id, sourcesList);
    }
  } catch (err) {
    dbConnected = false;
    dbError = err instanceof Error ? err.message : "Không thể kết nối PostgreSQL";
  }

  const enrichedLaws = await Promise.all(
    manifest.laws.map(async (law) => {
      const sourceDetails = await Promise.all(
        (law.sources || []).map(async (src) => {
          const cleanPath = (src.path || "").trim();
          if (!cleanPath) {
            return { path: "", part: src.part, exists: false, sizeBytes: 0 };
          }
          const abs = path.resolve(REPOSITORY_ROOT, cleanPath);
          try {
            const stat = await fs.stat(abs);
            return {
              path: cleanPath,
              part: src.part,
              exists: stat.isFile(),
              sizeBytes: stat.size,
            };
          } catch {
            return { path: cleanPath, part: src.part, exists: false, sizeBytes: 0 };
          }
        })
      );

      const hasValidSources =
        sourceDetails.length > 0 && sourceDetails.every((s) => s.path.length > 0 && s.exists);
      const dbInfo = dbDocsMap.get(law.id) ?? null;

      const ingested = law.amends
        ? Boolean(dbInfo && (dbInfo.patchCount > 0 || dbInfo.sourceHash))
        : Boolean(dbInfo && dbInfo.chunkCount > 0);

      // Read parsed JSON for pending/unmatched amendment details (targets not yet in repo/DB)
      const pendingTargets: PendingAmendmentDetail[] = [];
      const parsedJsonPath = path.join(REPOSITORY_ROOT, "scripts", "data", `${law.id}.json`);
      try {
        const parsedRaw = JSON.parse(await fs.readFile(parsedJsonPath, "utf-8")) as {
          unmatchedLaws?: Array<{ lawName?: string; patchCount?: number }>;
          patches?: Array<{ targetDocumentId?: string }>;
          embeddedPatches?: Array<{ targetDocumentId?: string }>;
        };
        for (const u of parsedRaw.unmatchedLaws ?? []) {
          if (u.lawName && (u.patchCount ?? 0) > 0) {
            pendingTargets.push({
              lawName: u.lawName,
              patchCount: u.patchCount ?? 0,
              reason: "NOT_IN_CONFIG",
            });
          }
        }
        const patchList = parsedRaw.patches ?? parsedRaw.embeddedPatches ?? [];
        const pendingCounts = new Map<string, number>();
        for (const p of patchList) {
          if (!p.targetDocumentId) continue;
          const targetDb = dbDocsMap.get(p.targetDocumentId);
          if (!targetDb || targetDb.chunkCount === 0) {
            pendingCounts.set(p.targetDocumentId, (pendingCounts.get(p.targetDocumentId) ?? 0) + 1);
          }
        }
        for (const [tId, count] of pendingCounts.entries()) {
          const targetManifest = manifest.laws.find((m) => m.id === tId);
          pendingTargets.push({
            targetId: tId,
            lawName: targetManifest?.title ?? tId,
            patchCount: count,
            reason: "NOT_INGESTED",
          });
        }
      } catch {
        // JSON not parsed yet; ignore
      }

      return {
        ...law,
        sourceDetails,
        hasValidSources,
        ingested,
        dbInfo,
        appliedTargets: appliedTargetsByCode.get(law.code) ?? [],
        amendedBySources: amendedByTargetId.get(law.id) ?? [],
        pendingTargets,
      };
    })
  );

  const totalChunks = Array.from(dbDocsMap.values()).reduce((sum, d) => sum + d.chunkCount, 0);
  const ingestedCount = enrichedLaws.filter((l) => l.ingested).length;
  const readyToIngestCount = enrichedLaws.filter((l) => l.hasValidSources).length;

  const q = (options.q || "").trim().toLowerCase();
  const filterMode = options.filter || "ALL";
  const selectedCollection = options.collection || "ALL";

  const filteredLaws = enrichedLaws.filter((law) => {
    const matchesSearch =
      !q ||
      law.title.toLowerCase().includes(q) ||
      law.code.toLowerCase().includes(q) ||
      law.id.toLowerCase().includes(q);

    const matchesFilter =
      filterMode === "ALL" ||
      (filterMode === "INGESTED" && law.ingested) ||
      (filterMode === "MISSING_SOURCE" && !law.hasValidSources) ||
      (filterMode === "AMENDMENT" && Boolean(law.amends));

    const matchesCollection =
      selectedCollection === "ALL" || law.collections.includes(selectedCollection);

    return matchesSearch && matchesFilter && matchesCollection;
  });

  const pageSize = Math.min(100, Math.max(1, Number(options.pageSize) || 10));
  const totalPages = Math.max(1, Math.ceil(filteredLaws.length / pageSize));
  const requestedPage = Number(options.page) || 1;
  const safePage = Math.min(totalPages, Math.max(1, requestedPage));
  const offset = (safePage - 1) * pageSize;
  const paginatedLaws = filteredLaws.slice(offset, offset + pageSize);

  return {
    collections: manifest.collections,
    laws: paginatedLaws,
    lawOptions: enrichedLaws.map((l) => ({
      id: l.id,
      title: l.title,
      amends: l.amends,
      collections: l.collections,
    })),
    pagination: {
      page: safePage,
      pageSize,
      totalItems: filteredLaws.length,
      totalPages,
    },
    stats: {
      totalLaws: enrichedLaws.length,
      readyToIngestCount,
      ingestedCount,
      totalChunks,
      totalCollections: manifest.collections.length,
    },
    dbConnected,
    dbError,
    ingestJob: currentIngestJob,
  };
}

export async function deleteLawFromDb(lawId: string): Promise<void> {
  const pool = getDbPool();
  await pool.query("DELETE FROM legal_documents WHERE id = $1;", [lawId]);
  await syncIngestedLawsToGoogleSheet();
}

export async function getLawTimelineDetail(lawId: string) {
  const pool = getDbPool();

  const docRes = await pool.query<{
    id: string;
    title: string;
    code_number: string;
    document_type: string;
    issuing_authority: string | null;
    issued_date: Date | null;
    effective_date: Date | null;
    status: string;
    official_source_url: string | null;
  }>(
    `SELECT id, title, code_number, document_type, issuing_authority,
            issued_date, effective_date, status, official_source_url
     FROM legal_documents
     WHERE id = $1
     LIMIT 1;`,
    [lawId]
  );

  if (docRes.rows.length === 0) {
    return null;
  }

  const doc = docRes.rows[0];
  const formatDate = (d: Date | string | null): string => {
    if (!d) return "";
    if (d instanceof Date) {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
    return String(d).slice(0, 10);
  };

  const chunksRes = await pool.query<{
    id: string;
    article_number: number;
    article_title: string | null;
    clause_number: string | null;
    point_letter: string | null;
    sort_order: string | null;
    is_latest: boolean;
    effective_from: Date | null;
    effective_to: Date | null;
    amendment_action: string | null;
    amended_by_doc_code: string | null;
    amendment_note: string | null;
    content: string;
    context_prefix: string;
  }>(
    `SELECT id, article_number, article_title, clause_number, point_letter, sort_order,
            is_latest, effective_from, effective_to, amendment_action,
            amended_by_doc_code, amendment_note, content, context_prefix
     FROM legal_chunks
     WHERE document_id = $1
     ORDER BY article_number ASC, sort_order ASC NULLS FIRST, is_latest DESC, created_at ASC;`,
    [lawId]
  );

  // Build old-content lookup for MODIFIED clauses: key = `${amendedByDocCode}|${articleNumber}|${clauseNumber}`
  const oldContentMap = new Map<string, string>();
  const amendingCodes = new Set<string>();

  for (const row of chunksRes.rows) {
    if (row.amended_by_doc_code) {
      amendingCodes.add(row.amended_by_doc_code);
    }
    if (!row.is_latest && row.amendment_action !== "ABOLISHED" && row.amended_by_doc_code) {
      const key = `${row.amended_by_doc_code}|${row.article_number}|${row.clause_number ?? ""}`;
      if (!oldContentMap.has(key)) {
        oldContentMap.set(key, row.content);
      }
    }
  }

  // Fetch metadata for all amending documents
  const amendingDocsMap = new Map<
    string,
    { id: string; title: string; issuedDate: string; effectiveDate: string; officialUrl: string }
  >();
  if (amendingCodes.size > 0) {
    const amdRes = await pool.query<{
      id: string;
      code_number: string;
      title: string;
      issued_date: Date | null;
      effective_date: Date | null;
      official_source_url: string | null;
    }>(
      `SELECT id, code_number, title, issued_date, effective_date, official_source_url
       FROM legal_documents
       WHERE code_number = ANY($1::varchar[]);`,
      [Array.from(amendingCodes)]
    );
    for (const r of amdRes.rows) {
      amendingDocsMap.set(r.code_number, {
        id: r.id,
        title: r.title,
        issuedDate: formatDate(r.issued_date),
        effectiveDate: formatDate(r.effective_date),
        officialUrl: r.official_source_url ?? "",
      });
    }
  }

  // Helper to separate letter-suffixed added articles (e.g. "15a") from their base article number (15)
  const resolveArticleInfo = (row: {
    article_number: number;
    article_title: string | null;
    content: string;
  }): { key: string; articleCode: string; articleTitle: string } => {
    const titleStr = (row.article_title ?? "").trim();
    const titleCodeMatch = titleStr.match(/^(\d+[a-zđ]+)\.\s+(.+)$/i);
    if (titleCodeMatch) {
      return {
        key: titleCodeMatch[1].toLowerCase(),
        articleCode: titleCodeMatch[1].toLowerCase(),
        articleTitle: titleCodeMatch[2].trim(),
      };
    }
    const contentCodeMatch = row.content.trim().match(/^Điều\s+(\d+[a-zđ]+)\.\s+([^\n]+)/i);
    if (contentCodeMatch) {
      return {
        key: contentCodeMatch[1].toLowerCase(),
        articleCode: contentCodeMatch[1].toLowerCase(),
        articleTitle: contentCodeMatch[2].trim(),
      };
    }
    return {
      key: String(row.article_number),
      articleCode: String(row.article_number),
      articleTitle: titleStr || `Điều ${row.article_number}`,
    };
  };

  // Group amendment changes by amending document code
  type TimelineChange = {
    articleNumber: number;
    articleCode: string;
    articleTitle: string;
    clauseNumber: string | null;
    pointLetter: string | null;
    action: "MODIFIED" | "ADDED" | "ABOLISHED";
    effectiveFrom: string;
    rawInstruction: string | null;
    newContent: string | null;
    oldContent: string | null;
  };
  const changesByCode = new Map<string, TimelineChange[]>();

  for (const row of chunksRes.rows) {
    const code = row.amended_by_doc_code;
    if (!code) continue;
    const artInfo = resolveArticleInfo(row);

    if (row.amendment_action === "MODIFIED" || row.amendment_action === "ADDED") {
      const list = changesByCode.get(code) ?? [];
      const key = `${code}|${row.article_number}|${row.clause_number ?? ""}`;
      list.push({
        articleNumber: row.article_number,
        articleCode: artInfo.articleCode,
        articleTitle: artInfo.articleTitle,
        clauseNumber: row.clause_number,
        pointLetter: row.point_letter,
        action: row.amendment_action,
        effectiveFrom: formatDate(row.effective_from),
        rawInstruction: row.amendment_note,
        newContent: row.content,
        oldContent: row.amendment_action === "MODIFIED" ? (oldContentMap.get(key) ?? null) : null,
      });
      changesByCode.set(code, list);
    } else if (row.amendment_action === "ABOLISHED") {
      const list = changesByCode.get(code) ?? [];
      list.push({
        articleNumber: row.article_number,
        articleCode: artInfo.articleCode,
        articleTitle: artInfo.articleTitle,
        clauseNumber: row.clause_number,
        pointLetter: row.point_letter,
        action: "ABOLISHED",
        effectiveFrom: formatDate(row.effective_to),
        rawInstruction: row.amendment_note,
        newContent: null,
        oldContent: row.content,
      });
      changesByCode.set(code, list);
    }
  }

  const timeline = [
    {
      kind: "BASE" as const,
      sourceId: doc.id,
      codeNumber: doc.code_number,
      title: `${doc.title} (Ban hành văn bản gốc)`,
      issuedDate: formatDate(doc.issued_date),
      effectiveDate: formatDate(doc.effective_date),
      officialUrl: doc.official_source_url ?? "",
      changes: [] as TimelineChange[],
    },
    ...Array.from(changesByCode.entries())
      .map(([code, changes]) => {
        const meta = amendingDocsMap.get(code);
        const fallbackEff = changes.find((c) => c.effectiveFrom)?.effectiveFrom ?? "";
        return {
          kind: "AMENDMENT" as const,
          sourceId: meta?.id ?? null,
          codeNumber: code,
          title: meta?.title ?? `Văn bản sửa đổi, bổ sung số ${code}`,
          issuedDate: meta?.issuedDate ?? "",
          effectiveDate: meta?.effectiveDate || fallbackEff,
          officialUrl: meta?.officialUrl ?? "",
          changes,
        };
      })
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)),
  ];

  // Group current & abolished clauses by Article (keyed by articleCode so e.g. "15a" is separate from "15")
  const articlesMap = new Map<
    string,
    {
      articleNumber: number;
      articleCode: string;
      articleTitle: string;
      contextPrefix: string;
      clauses: Array<{
        id: string;
        clauseNumber: string | null;
        content: string;
        isLatest: boolean;
        amendmentAction: string;
        amendedByDocCode: string | null;
        effectiveFrom: string;
        effectiveTo: string;
      }>;
    }
  >();

  for (const row of chunksRes.rows) {
    // Show active (is_latest) chunks and abolished chunks (so users see what was abolished in context)
    if (!row.is_latest && row.amendment_action !== "ABOLISHED") continue;

    const artInfo = resolveArticleInfo(row);
    let article = articlesMap.get(artInfo.key);
    if (!article) {
      article = {
        articleNumber: row.article_number,
        articleCode: artInfo.articleCode,
        articleTitle: artInfo.articleTitle,
        contextPrefix: row.context_prefix,
        clauses: [],
      };
      articlesMap.set(artInfo.key, article);
    }
    article.clauses.push({
      id: row.id,
      clauseNumber: row.clause_number,
      content: row.content,
      isLatest: row.is_latest,
      amendmentAction: row.amendment_action ?? "ORIGINAL",
      amendedByDocCode: row.amended_by_doc_code,
      effectiveFrom: formatDate(row.effective_from),
      effectiveTo: formatDate(row.effective_to),
    });
  }

  return {
    document: {
      id: doc.id,
      title: doc.title,
      codeNumber: doc.code_number,
      documentType: doc.document_type,
      issuingAuthority: doc.issuing_authority,
      issuedDate: formatDate(doc.issued_date),
      effectiveDate: formatDate(doc.effective_date),
      status: doc.status,
      officialUrl: doc.official_source_url ?? "",
    },
    timeline,
    articles: Array.from(articlesMap.values()).sort(
      (a, b) =>
        a.articleNumber - b.articleNumber ||
        a.articleCode.localeCompare(b.articleCode, "vi")
    ),
  };
}

function appendJobLog(line: string) {
  const trimmed = line.replace(/\r$/, "");
  if (!trimmed) return;
  currentIngestJob.logs.push(trimmed);
  if (currentIngestJob.logs.length > 500) {
    currentIngestJob.logs = currentIngestJob.logs.slice(-500);
  }
}

function runCommandAsync(command: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    appendJobLog(`$ ${command} ${args.join(" ")}`);
    const child = spawn(command, args, {
      cwd: REPOSITORY_ROOT,
      shell: process.platform === "win32",
      env: process.env,
    });

    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf-8");
      for (const line of text.split("\n")) {
        appendJobLog(line);
      }
    };

    child.stdout?.on("data", handleChunk);
    child.stderr?.on("data", handleChunk);
    child.on("error", (err) => reject(err));
    child.on("close", (code) => resolve(code ?? 1));
  });
}

export function getIngestStatus(): IngestJobState {
  return currentIngestJob;
}

export function startIngestJob(lawId?: string): IngestJobState {
  if (currentIngestJob.status === "running") {
    throw new Error("Một tiến trình ingest khác đang chạy. Vui lòng đợi hoàn tất.");
  }

  const pythonPath = resolvePythonPath();
  const packageManager = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const jobId = `ingest-${Date.now()}`;

  currentIngestJob = {
    id: jobId,
    status: "running",
    step: "parsing",
    targetLawId: lawId || null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    logs: [
      `[${new Date().toLocaleTimeString("vi-VN")}] Bắt đầu quy trình tự động ingest${lawId ? ` cho văn bản: ${lawId}` : " toàn bộ kho luật"}...`,
    ],
  };

  // Run pipeline asynchronously in background
  (async () => {
    try {
      const parseArgs = ["scripts/batch_parse.py"];
      if (lawId) {
        parseArgs.push("--law", lawId);
      }

      currentIngestJob.step = "parsing";
      const parseCode = await runCommandAsync(pythonPath, parseArgs);
      if (parseCode !== 0) {
        throw new Error(`Bước parse tài liệu thất bại (exit code ${parseCode}).`);
      }

      currentIngestJob.step = "migrating";
      const migrateCode = await runCommandAsync(packageManager, ["db:migrate"]);
      if (migrateCode !== 0) {
        throw new Error(`Bước migrate database thất bại (exit code ${migrateCode}).`);
      }

      currentIngestJob.step = "ingesting";
      const ingestCode = await runCommandAsync(packageManager, [
        "--filter",
        "@legal-mind/db",
        "ingest",
      ]);
      if (ingestCode !== 0) {
        throw new Error(`Bước tạo embedding & nạp DB thất bại (exit code ${ingestCode}).`);
      }

      currentIngestJob.step = "completed";
      currentIngestJob.status = "success";
      currentIngestJob.finishedAt = new Date().toISOString();
      appendJobLog(`[${new Date().toLocaleTimeString("vi-VN")}] ✅ Hoàn tất ingest dữ liệu vào hệ thống!`);
    } catch (err) {
      currentIngestJob.step = "failed";
      currentIngestJob.status = "error";
      currentIngestJob.finishedAt = new Date().toISOString();
      const message = err instanceof Error ? err.message : "Lỗi không xác định khi ingest";
      currentIngestJob.error = message;
      appendJobLog(`❌ LỖI: ${message}`);
    }
  })();

  return currentIngestJob;
}

