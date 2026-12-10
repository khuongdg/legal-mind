import type {
  ChatMessageRecord,
  ChatSessionDetail,
  ChatSessionSummary,
  Citation,
  ScenarioAnalysisResult,
} from "@legal-mind/legal-schemas";

const STORAGE_KEY = "legal_mind_chat_sessions_v1";

function readLocalStore(): Record<string, ChatSessionDetail> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStore(store: Record<string, ChatSessionDetail>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch (err) {
    console.warn("Could not persist chat history to localStorage:", err);
  }
}

function sortSessions(sessions: ChatSessionSummary[]): ChatSessionSummary[] {
  return [...sessions].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

function toSummary(detail: ChatSessionDetail): ChatSessionSummary {
  const { messages: _messages, ...summary } = detail;
  return summary;
}

export function inferClientLegalCategory(text: string, scope?: string): string {
  const normalized = `${scope || ""} ${text}`.toLocaleLowerCase("vi");
  if (/(lao động|nghỉ việc|sa thải|đơn phương chấm dứt|hđlđ|tiền lương|bhxh|thai sản|thử việc)/.test(normalized)) {
    return "Lao động";
  }
  if (/(doanh nghiệp|công ty|tnhh|cổ phần|đăng ký kinh doanh|đkkd|cổ đông|vốn điều lệ)/.test(normalized)) {
    return "Doanh nghiệp";
  }
  if (/(thương mại|phạt vi phạm|mua bán hàng hóa|thuế|hóa đơn)/.test(normalized)) {
    return "Thương mại";
  }
  if (/(hợp đồng|đặt cọc|thuê nhà|thuê văn phòng|vi phạm hợp đồng)/.test(normalized)) {
    return "Hợp đồng";
  }
  if (/(hôn nhân|ly hôn|nuôi con|tài sản chung|kết hôn)/.test(normalized)) {
    return "Hôn nhân";
  }
  if (/(đất đai|sổ đỏ|quyền sử dụng đất|chuyển nhượng đất)/.test(normalized)) {
    return "Đất đai";
  }
  if (/(hình sự|tội phạm|khởi tố|tạm giam|án treo)/.test(normalized)) {
    return "Hình sự";
  }
  if (/(dân sự|thừa kế|di chúc|bồi thường thiệt hại|vay tài sản|lãi suất)/.test(normalized)) {
    return "Dân sự";
  }
  return "Pháp luật chung";
}

function buildTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Cuộc hội thoại mới";
  return cleaned.length <= 80 ? cleaned : `${cleaned.slice(0, 77).trimEnd()}...`;
}

function buildPreview(text: string): string {
  const plain = text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
  return plain.length <= 180 ? plain : `${plain.slice(0, 177).trimEnd()}...`;
}

export function formatHistoryDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / (1000 * 60 * 60 * 24));

  const timeStr = date.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  if (diffDays === 0) return `Hôm nay, ${timeStr}`;
  if (diffDays === 1) return `Hôm qua, ${timeStr}`;

  const dateStr = date.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return `${dateStr} · ${timeStr}`;
}

export function getLocalChatSessions(): ChatSessionSummary[] {
  const store = readLocalStore();
  return sortSessions(Object.values(store).map(toSummary));
}

export async function fetchChatSessions(): Promise<ChatSessionSummary[]> {
  const localStore = readLocalStore();

  try {
    const res = await fetch("/api/chat/sessions?limit=100");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const serverSessions: ChatSessionSummary[] = Array.isArray(data.sessions) ? data.sessions : [];

    // Merge server summaries with any local-only offline sessions
    const mergedMap = new Map<string, ChatSessionSummary>();
    for (const session of serverSessions) {
      mergedMap.set(session.id, session);
    }
    for (const localSession of Object.values(localStore)) {
      if (!mergedMap.has(localSession.id) && localSession.id.startsWith("local-")) {
        mergedMap.set(localSession.id, toSummary(localSession));
      }
    }

    return sortSessions(Array.from(mergedMap.values()));
  } catch {
    return sortSessions(Object.values(localStore).map(toSummary));
  }
}

export async function fetchChatSessionDetail(sessionId: string): Promise<ChatSessionDetail | null> {
  const localStore = readLocalStore();

  if (!sessionId.startsWith("local-")) {
    try {
      const res = await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.session) {
          localStore[sessionId] = data.session;
          writeLocalStore(localStore);
          return data.session as ChatSessionDetail;
        }
      }
    } catch {
      // Fallback to local cache below
    }
  }

  return localStore[sessionId] ?? null;
}

export function persistExchangeLocally(input: {
  previousSessionId?: string | null;
  resolvedSessionId?: string;
  sessionTitle?: string;
  category?: string;
  scope: string;
  userMessage: { id: string; content: string };
  assistantMessage: {
    id: string;
    content: string;
    citations?: Citation[];
    reasoningSteps?: string[];
    scenarioResult?: ScenarioAnalysisResult;
  };
}): string {
  const store = readLocalStore();
  const targetId =
    input.resolvedSessionId ||
    input.previousSessionId ||
    `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const existing =
    (input.previousSessionId && store[input.previousSessionId]) || store[targetId];

  if (input.previousSessionId && input.previousSessionId !== targetId && store[input.previousSessionId]) {
    delete store[input.previousSessionId];
  }

  const now = new Date().toISOString();
  const newUserRecord: ChatMessageRecord = {
    id: input.userMessage.id,
    sessionId: targetId,
    role: "user",
    content: input.userMessage.content,
    citations: [],
    reasoningSteps: [],
    createdAt: now,
  };
  const newAssistantRecord: ChatMessageRecord = {
    id: input.assistantMessage.id,
    sessionId: targetId,
    role: "assistant",
    content: input.assistantMessage.content,
    citations: input.assistantMessage.citations || [],
    reasoningSteps: input.assistantMessage.reasoningSteps || [],
    scenarioResult: input.assistantMessage.scenarioResult,
    createdAt: now,
  };

  const messages = [...(existing?.messages || []), newUserRecord, newAssistantRecord];
  const newCitationsCount = input.assistantMessage.citations?.length || 0;

  store[targetId] = {
    id: targetId,
    title: existing?.title || input.sessionTitle || buildTitle(input.userMessage.content),
    category: existing?.category || input.category || inferClientLegalCategory(input.userMessage.content, input.scope),
    scope: input.scope || existing?.scope || "Pháp luật Việt Nam",
    isPinned: existing?.isPinned ?? false,
    lastMessagePreview: buildPreview(input.assistantMessage.content),
    citationsCount: (existing?.citationsCount || 0) + newCitationsCount,
    messageCount: messages.length,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    messages,
  };

  writeLocalStore(store);
  return targetId;
}

export async function renameChatSession(sessionId: string, title: string): Promise<ChatSessionSummary | null> {
  const cleaned = buildTitle(title);
  const store = readLocalStore();
  if (store[sessionId]) {
    store[sessionId] = { ...store[sessionId], title: cleaned };
    writeLocalStore(store);
  }

  if (!sessionId.startsWith("local-")) {
    try {
      const res = await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: cleaned }),
      });
      if (res.ok) {
        const data = await res.json();
        return data.session ?? null;
      }
    } catch {
      // Local update already applied
    }
  }

  return store[sessionId] ? toSummary(store[sessionId]) : null;
}

export async function togglePinChatSession(
  sessionId: string,
  isPinned: boolean
): Promise<ChatSessionSummary | null> {
  const store = readLocalStore();
  if (store[sessionId]) {
    store[sessionId] = { ...store[sessionId], isPinned };
    writeLocalStore(store);
  }

  if (!sessionId.startsWith("local-")) {
    try {
      const res = await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPinned }),
      });
      if (res.ok) {
        const data = await res.json();
        return data.session ?? null;
      }
    } catch {
      // Local update already applied
    }
  }

  return store[sessionId] ? toSummary(store[sessionId]) : null;
}

export async function removeChatSession(sessionId: string): Promise<void> {
  const store = readLocalStore();
  if (store[sessionId]) {
    delete store[sessionId];
    writeLocalStore(store);
  }

  if (!sessionId.startsWith("local-")) {
    try {
      await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      });
    } catch {
      // Local removal already applied
    }
  }
}

export async function clearChatHistory(): Promise<void> {
  writeLocalStore({});
  try {
    await fetch("/api/chat/sessions", { method: "DELETE" });
  } catch {
    // Local store already cleared
  }
}

