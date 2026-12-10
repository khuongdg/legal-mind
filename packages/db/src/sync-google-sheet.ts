import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getDbPool } from "./client";

const execFileAsync = promisify(execFile);

const DEFAULT_SPREADSHEET_ID = "1Fsu-hjy_icCWjPOo-y3aiNEhAzKMYjK_zgZDERpSkiI";
const DEFAULT_SHEET_NAME = "Sheet1";
const MARKED_STATUS = "Đã nạp";
const UNMARKED_STATUS = "Chưa nạp";

interface BatchWriteOp {
  op: "write";
  range: string;
  data: string[][];
}

function resolveGsheetsBinary(): string {
  const homeDir = os.homedir();
  const antigravityBin = path.join(homeDir, ".gemini", "antigravity", "bin", "gsheets");
  if (existsSync(antigravityBin)) {
    return antigravityBin;
  }
  return "gsheets";
}

async function fetchIngestedCodes(): Promise<string[]> {
  const pool = getDbPool();
  const res = await pool.query<{ code_number: string }>(
    `SELECT DISTINCT TRIM(code_number) AS code_number
     FROM legal_documents
     WHERE code_number IS NOT NULL AND TRIM(code_number) <> ''
     ORDER BY code_number;`
  );
  return res.rows.map((row) => row.code_number);
}

async function syncViaWebhook(
  webhookUrl: string,
  spreadsheetId: string,
  sheetName: string,
  ingestedCodes: string[]
): Promise<void> {
  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "mark_ingested",
      spreadsheetId,
      sheetName,
      markValue: MARKED_STATUS,
      unmarkValue: UNMARKED_STATUS,
      ingestedCodes,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Webhook returned ${response.status}: ${body || response.statusText}`);
  }

  const result = (await response.json().catch(() => null)) as
    | { updated?: number; matched?: number; message?: string }
    | null;
  if (result && typeof result.updated === "number") {
    console.log(
      `Google Sheet sync (webhook): marked ${result.updated} new row(s) as "${MARKED_STATUS}" (matched ${result.matched ?? ingestedCodes.length}).`
    );
  } else {
    console.log(`Google Sheet sync (webhook): synced ${ingestedCodes.length} ingested code(s).`);
  }
}

async function syncViaGsheetsCli(
  spreadsheetId: string,
  sheetName: string,
  ingestedCodes: string[]
): Promise<void> {
  const gsheetsBin = resolveGsheetsBinary();
  const codeSet = new Set(ingestedCodes);

  const { stdout } = await execFileAsync(
    gsheetsBin,
    ["readonly", "read", spreadsheetId, `${sheetName}!C1:E`],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const lines = stdout.split(/\r?\n/);
  const ops: BatchWriteOp[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (!line) continue;
    const cols = line.split("\t");
    const code = (cols[0] ?? "").trim();
    const status = (cols[2] ?? "").trim();

    if (!code) continue;

    if (codeSet.has(code) && status !== MARKED_STATUS) {
      const rowNum = idx + 1;
      ops.push({
        op: "write",
        range: `${sheetName}!E${rowNum}`,
        data: [[MARKED_STATUS]],
      });
    } else if (!codeSet.has(code) && status === MARKED_STATUS) {
      const rowNum = idx + 1;
      ops.push({
        op: "write",
        range: `${sheetName}!E${rowNum}`,
        data: [[UNMARKED_STATUS]],
      });
    }
  }

  if (ops.length === 0) {
    console.log(
      `Google Sheet sync: all ${ingestedCodes.length} ingested document(s) are already marked "${MARKED_STATUS}".`
    );
    return;
  }

  const tempFile = path.join(os.tmpdir(), `legal-mind-gsheets-sync-${Date.now()}.json`);
  try {
    await fs.writeFile(tempFile, JSON.stringify(ops, null, 2), "utf-8");
    await execFileAsync(gsheetsBin, ["mutate", "batch", spreadsheetId, "-f", tempFile], {
      maxBuffer: 10 * 1024 * 1024,
    });
    console.log(
      `Google Sheet sync (gsheets): marked ${ops.length} row(s) as "${MARKED_STATUS}".`
    );
  } finally {
    await fs.rm(tempFile, { force: true }).catch(() => undefined);
  }
}

/**
 * Sync ingested legal_documents code numbers to the tracking Google Sheet.
 * Non-fatal: logs a warning instead of failing the ingestion pipeline.
 */
export async function syncIngestedLawsToGoogleSheet(): Promise<void> {
  if (process.env.GOOGLE_SHEETS_SYNC_ENABLED === "false") {
    return;
  }

  const spreadsheetId =
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() || DEFAULT_SPREADSHEET_ID;
  const sheetName = process.env.GOOGLE_SHEETS_TAB_NAME?.trim() || DEFAULT_SHEET_NAME;
  const webhookUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim();

  try {
    const ingestedCodes = await fetchIngestedCodes();

    if (webhookUrl) {
      await syncViaWebhook(webhookUrl, spreadsheetId, sheetName, ingestedCodes);
    } else {
      await syncViaGsheetsCli(spreadsheetId, sheetName, ingestedCodes);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `Warning: Google Sheet sync skipped (${message}). Set GOOGLE_SHEETS_WEBHOOK_URL in .env for standalone terminal/UI sync.`
    );
  }
}

if (import.meta.main) {
  syncIngestedLawsToGoogleSheet()
    .catch((error) => {
      console.error("Google Sheet sync failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await getDbPool().end();
    });
}

