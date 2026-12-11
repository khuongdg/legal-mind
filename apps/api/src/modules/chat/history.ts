import { getDbPool, query } from "@legal-mind/db";
import type {
  ChatMessageRecord,
  ChatSessionDetail,
  ChatSessionSummary,
  Citation,
  ScenarioAnalysisResult,
} from "@legal-mind/legal-schemas";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let tablesInitialized = false;
let tablesInitPromise: Promise<void> | null = null;

export function isValidUuid(value?: string | null): value is string {
  return Boolean(value && UUID_REGEX.test(value.trim()));
}

export function buildSessionTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Cuộc hội thoại mới";
  if (cleaned.length <= 80) return cleaned;
  return `${cleaned.slice(0, 77).trimEnd()}...`;
}

export function buildPreviewSnippet(text: string): string {
  const plain = text
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= 180) return plain;
  return `${plain.slice(0, 177).trimEnd()}...`;
}

export function inferLegalCategory(text: string, scope?: string): string {
  const normalized = `${scope || ""} ${text}`.toLocaleLowerCase("vi");

  if (/(lao động|nghỉ việc|sa thải|đơn phương chấm dứt|hđlđ|tiền lương|bảo hiểm xã hội|bhxh|thai sản|thử việc)/.test(normalized)) {
    return "Lao động";
  }
  if (/(doanh nghiệp|công ty|tnhh|cổ phần|đăng ký kinh doanh|đkkd|cổ đông|vốn điều lệ|đầu tư)/.test(normalized)) {
    return "Doanh nghiệp";
  }
  if (/(thương mại|phạt vi phạm|mua bán hàng hóa|nhượng quyền|xúc tiến thương mại|thuế|hóa đơn)/.test(normalized)) {
    return "Thương mại";
  }
  if (/(hợp đồng|đặt cọc|thuê nhà|thuê văn phòng|bên a|bên b|thanh lý hợp đồng|vi phạm hợp đồng)/.test(normalized)) {
    return "Hợp đồng";
  }
  if (/(hôn nhân|ly hôn|nuôi con|tài sản chung|kết hôn|gia đình)/.test(normalized)) {
    return "Hôn nhân";
  }
  if (/(đất đai|sổ đỏ|quyền sử dụng đất|giải phóng mặt bằng|chuyển nhượng đất|bất động sản)/.test(normalized)) {
    return "Đất đai";
  }
  if (/(hình sự|tội phạm|truy cứu trách nhiệm|khởi tố|tạm giam|án treo|phạt tù)/.test(normalized)) {
    return "Hình sự";
  }
  if (/(dân sự|thừa kế|di chúc|bồi thường thiệt hại|vay tài sản|lãi suất|giao dịch dân sự)/.test(normalized)) {
    return "Dân sự";
  }
  return "Pháp luật chung";
}

export async function ensureChatHistoryTables(): Promise<void> {
  if (tablesInitialized) return;
  if (tablesInitPromise) return tablesInitPromise;

  tablesInitPromise = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS chat_sessions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          category VARCHAR(80) DEFAULT 'Pháp luật chung',
          scope VARCHAR(120) DEFAULT 'Pháp luật Việt Nam',
          is_pinned BOOLEAN DEFAULT FALSE,
          last_message_preview TEXT DEFAULT '',
          citations_count INT DEFAULT 0,
          message_count INT DEFAULT 0,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
      `);
      await query(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          role VARCHAR(20) NOT NULL,
          content TEXT NOT NULL,
          citations JSONB DEFAULT '[]'::jsonb,
          reasoning_steps JSONB DEFAULT '[]'::jsonb,
          scenario_result JSONB,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
      `);
      await query(`
        CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at
          ON chat_sessions(is_pinned DESC, updated_at DESC);
      `);
      await query(`
        CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id
          ON chat_messages(session_id, created_at ASC);
      `);
      tablesInitialized = true;
    } finally {
      tablesInitPromise = null;
    }
  })();

  return tablesInitPromise;
}

type SessionRow = {
  id: string;
  title: string;
  category: string | null;
  scope: string | null;
  is_pinned: boolean | null;
  last_message_preview: string | null;
  citations_count: number | null;
  message_count: number | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type MessageRow = {
  id: string;
  session_id: string;
  role: string;
  content: string;
  citations: Citation[] | null;
  reasoning_steps: string[] | null;
  scenario_result: ScenarioAnalysisResult | null;
  created_at: Date | string;
};

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapSessionRow(row: SessionRow): ChatSessionSummary {
  return {
    id: row.id,
    title: row.title,
    category: row.category || "Pháp luật chung",
    scope: row.scope || "Pháp luật Việt Nam",
    isPinned: Boolean(row.is_pinned),
    lastMessagePreview: row.last_message_preview || "",
    citationsCount: Number(row.citations_count || 0),
    messageCount: Number(row.message_count || 0),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapMessageRow(row: MessageRow): ChatMessageRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    citations: Array.isArray(row.citations) ? row.citations : [],
    reasoningSteps: Array.isArray(row.reasoning_steps) ? row.reasoning_steps : [],
    scenarioResult: row.scenario_result ?? undefined,
    createdAt: toIsoString(row.created_at),
  };
}

export async function listChatSessions(options?: {
  q?: string;
  category?: string;
  pinnedOnly?: boolean;
  limit?: number;
  offset?: number;
}): Promise<{ sessions: ChatSessionSummary[]; total: number; categories: string[] }> {
  await ensureChatHistoryTables();

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options?.q?.trim()) {
    params.push(`%${options.q.trim()}%`);
    const idx = params.length;
    conditions.push(`(title ILIKE $${idx} OR last_message_preview ILIKE $${idx})`);
  }

  if (options?.category && options.category !== "ALL") {
    params.push(options.category);
    conditions.push(`category = $${params.length}`);
  }

  if (options?.pinnedOnly) {
    conditions.push(`is_pinned = TRUE`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
  const offset = Math.max(options?.offset ?? 0, 0);

  const countResult = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM chat_sessions ${whereClause}`,
    params
  );

  const listParams = [...params, limit, offset];
  const rowsResult = await query<SessionRow>(
    `SELECT id, title, category, scope, is_pinned, last_message_preview, citations_count, message_count, created_at, updated_at
     FROM chat_sessions
     ${whereClause}
     ORDER BY is_pinned DESC, updated_at DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );

  const catResult = await query<{ category: string }>(
    `SELECT DISTINCT category FROM chat_sessions WHERE category IS NOT NULL AND category <> '' ORDER BY category ASC`
  );

  return {
    sessions: rowsResult.rows.map(mapSessionRow),
    total: Number(countResult.rows[0]?.count || 0),
    categories: catResult.rows.map((r) => r.category),
  };
}

export async function getChatSessionById(sessionId: string): Promise<ChatSessionDetail | null> {
  if (!isValidUuid(sessionId)) return null;
  await ensureChatHistoryTables();

  const sessionRes = await query<SessionRow>(
    `SELECT id, title, category, scope, is_pinned, last_message_preview, citations_count, message_count, created_at, updated_at
     FROM chat_sessions
     WHERE id = $1`,
    [sessionId]
  );

  const sessionRow = sessionRes.rows[0];
  if (!sessionRow) return null;

  const messagesRes = await query<MessageRow>(
    `SELECT id, session_id, role, content, citations, reasoning_steps, scenario_result, created_at
     FROM chat_messages
     WHERE session_id = $1
     ORDER BY created_at ASC`,
    [sessionId]
  );

  return {
    ...mapSessionRow(sessionRow),
    messages: messagesRes.rows.map(mapMessageRow),
  };
}

export async function createChatSession(input?: {
  title?: string;
  scope?: string;
  category?: string;
}): Promise<ChatSessionSummary> {
  await ensureChatHistoryTables();
  const title = buildSessionTitle(input?.title || "Cuộc hội thoại mới");
  const scope = input?.scope || "Pháp luật Việt Nam";
  const category = input?.category || inferLegalCategory(title, scope);

  const res = await query<SessionRow>(
    `INSERT INTO chat_sessions (title, category, scope)
     VALUES ($1, $2, $3)
     RETURNING id, title, category, scope, is_pinned, last_message_preview, citations_count, message_count, created_at, updated_at`,
    [title, category, scope]
  );

  return mapSessionRow(res.rows[0]);
}

export async function updateChatSession(
  sessionId: string,
  updates: { title?: string; isPinned?: boolean; category?: string }
): Promise<ChatSessionSummary | null> {
  if (!isValidUuid(sessionId)) return null;
  await ensureChatHistoryTables();

  const setClauses: string[] = [];
  const params: unknown[] = [];

  if (typeof updates.title === "string" && updates.title.trim()) {
    params.push(buildSessionTitle(updates.title));
    setClauses.push(`title = $${params.length}`);
  }
  if (typeof updates.isPinned === "boolean") {
    params.push(updates.isPinned);
    setClauses.push(`is_pinned = $${params.length}`);
  }
  if (typeof updates.category === "string" && updates.category.trim()) {
    params.push(updates.category.trim());
    setClauses.push(`category = $${params.length}`);
  }

  if (setClauses.length === 0) {
    const existing = await getChatSessionById(sessionId);
    if (!existing) return null;
    const { messages: _messages, ...summary } = existing;
    return summary;
  }

  params.push(sessionId);
  const res = await query<SessionRow>(
    `UPDATE chat_sessions
     SET ${setClauses.join(", ")}
     WHERE id = $${params.length}
     RETURNING id, title, category, scope, is_pinned, last_message_preview, citations_count, message_count, created_at, updated_at`,
    params
  );

  return res.rows[0] ? mapSessionRow(res.rows[0]) : null;
}

export async function deleteChatSession(sessionId: string): Promise<boolean> {
  if (!isValidUuid(sessionId)) return false;
  await ensureChatHistoryTables();

  const res = await query(`DELETE FROM chat_sessions WHERE id = $1`, [sessionId]);
  return (res.rowCount ?? 0) > 0;
}

export async function clearAllChatSessions(): Promise<number> {
  await ensureChatHistoryTables();
  const res = await query(`DELETE FROM chat_sessions`);
  return res.rowCount ?? 0;
}

export async function appendChatExchange(input: {
  sessionId?: string;
  scope?: string;
  isCancelled?: () => boolean;
  userMessage: string;
  assistantReply: {
    replyText: string;
    citations: Citation[];
    reasoningSteps: string[];
    scenarioResult?: ScenarioAnalysisResult;
  };
}): Promise<{ sessionId: string; sessionTitle: string; category: string }> {
  await ensureChatHistoryTables();

  const pool = getDbPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    let resolvedSessionId = isValidUuid(input.sessionId) ? input.sessionId : null;
    let sessionTitle = buildSessionTitle(input.userMessage);
    let category = inferLegalCategory(input.userMessage, input.scope);
    const scope = input.scope || "Pháp luật Việt Nam";

    if (resolvedSessionId) {
      const existing = await client.query<{ id: string; title: string; category: string }>(
        `SELECT id, title, category FROM chat_sessions WHERE id = $1`,
        [resolvedSessionId]
      );
      if (existing.rows[0]) {
        sessionTitle = existing.rows[0].title;
        category = existing.rows[0].category || category;
      } else {
        resolvedSessionId = null;
      }
    }

    if (!resolvedSessionId) {
      const created = await client.query<{ id: string }>(
        `INSERT INTO chat_sessions (title, category, scope)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [sessionTitle, category, scope]
      );
      resolvedSessionId = created.rows[0].id;
    }

    await client.query(
      `INSERT INTO chat_messages (session_id, role, content)
       VALUES ($1, 'user', $2)`,
      [resolvedSessionId, input.userMessage]
    );

    await client.query(
      `INSERT INTO chat_messages (session_id, role, content, citations, reasoning_steps, scenario_result)
       VALUES ($1, 'assistant', $2, $3::jsonb, $4::jsonb, $5::jsonb)`,
      [
        resolvedSessionId,
        input.assistantReply.replyText,
        JSON.stringify(input.assistantReply.citations || []),
        JSON.stringify(input.assistantReply.reasoningSteps || []),
        input.assistantReply.scenarioResult
          ? JSON.stringify(input.assistantReply.scenarioResult)
          : null,
      ]
    );

    const preview = buildPreviewSnippet(input.assistantReply.replyText);
    const newCitationsCount = input.assistantReply.citations?.length || 0;

    await client.query(
      `UPDATE chat_sessions
       SET last_message_preview = $2,
           scope = $3,
           citations_count = citations_count + $4,
           message_count = message_count + 2,
           updated_at = NOW()
       WHERE id = $1`,
      [resolvedSessionId, preview, scope, newCitationsCount]
    );

    if (input.isCancelled?.()) throw new Error("Chat request cancelled");
    await client.query("COMMIT");

    return {
      sessionId: resolvedSessionId,
      sessionTitle,
      category,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

