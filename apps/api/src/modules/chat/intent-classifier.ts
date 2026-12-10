import { getServerEnv } from "@legal-mind/env";
import { matchDocumentsInText, type DocumentCatalogEntry } from "../rag/service";

export type ChatIntent = "LEGAL_RETRIEVAL" | "DOCUMENT_METADATA" | "GENERAL_CONVERSATION" | "UNSAFE_EVASION";
export type ChatIntentResult = { intent: ChatIntent; standaloneQuery?: string };
export type ChatMessage = { role: string; content: string };
export type ChatIntentClassifier = (message: string, messages: ChatMessage[]) => Promise<ChatIntent | ChatIntentResult | null>;

/**
 * Bổ sung ngữ cảnh Điều/Bộ luật từ lịch sử hội thoại cho câu hỏi nối tiếp dạng tra cứu Điều/Khoản (0 token LLM).
 */
export function resolveFollowUpQueryByRule(
  message: string,
  messages: ChatMessage[],
  catalog: DocumentCatalogEntry[]
): string | null {
  if (messages.length <= 1) return null;

  const normCurrent = message.normalize("NFC");
  const hasArticleInCurrent = /(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+\d+(?:[^\p{L}\p{N}]|$)/iu.test(normCurrent);
  const hasClauseInCurrent = /(?:^|[^\p{L}\p{N}])(?:khoản|khoan)\s+\d+[a-zđ]?(?:[^\p{L}\p{N}]|$)/iu.test(normCurrent);
  const currentDocs = matchDocumentsInText(normCurrent, catalog);

  if (!hasArticleInCurrent && !hasClauseInCurrent) return null;
  if (hasArticleInCurrent && currentDocs.length > 0) return null;

  const priorMessages = messages.slice(0, -1).reverse();
  let inheritedArticle: string | undefined;
  let inheritedDocTitle: string | undefined;

  for (const prev of priorMessages) {
    if (!inheritedArticle) {
      const artMatch = /(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+(\d+)(?:[^\p{L}\p{N}]|$)/iu.exec(
        prev.content.normalize("NFC")
      );
      if (artMatch) inheritedArticle = artMatch[1];
    }
    if (!inheritedDocTitle && currentDocs.length === 0) {
      const matched = matchDocumentsInText(prev.content, catalog);
      if (matched.length > 0) inheritedDocTitle = matched[0].title;
    }
    if ((hasArticleInCurrent || inheritedArticle) && (currentDocs.length > 0 || inheritedDocTitle)) {
      break;
    }
  }

  if (hasClauseInCurrent && !hasArticleInCurrent && inheritedArticle) {
    const docPart = currentDocs[0]?.title ?? inheritedDocTitle ?? "";
    return docPart
      ? `${message.trim()} (Điều ${inheritedArticle} ${docPart})`
      : `${message.trim()} (Điều ${inheritedArticle})`;
  }

  if (hasArticleInCurrent && currentDocs.length === 0 && inheritedDocTitle) {
    return `${message.trim()} (${inheritedDocTitle})`;
  }

  return null;
}

function buildRecentConversationWindow(messages: ChatMessage[], recentCount = 5): ChatMessage[] {
  if (messages.length <= recentCount) return messages;

  const recent = messages.slice(-recentCount);
  const firstUserIndex = messages.findIndex((m) => m.role === "user");
  if (firstUserIndex < 0 || firstUserIndex >= messages.length - recentCount) {
    return recent;
  }

  const firstUserMsg = messages[firstUserIndex];
  const pinnedContent = firstUserMsg.content.length > 500
    ? `${firstUserMsg.content.slice(0, 500)}...`
    : firstUserMsg.content;

  return [{ role: firstUserMsg.role, content: `[Ngữ cảnh mở đầu] ${pinnedContent}` }, ...recent];
}

export async function classifyChatIntent(message: string, messages: ChatMessage[]): Promise<ChatIntentResult | null> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return null;

  const isMultiTurn = messages.length > 1;
  const systemInstruction = isMultiTurn
    ? "Phân loại duy nhất ý định tin nhắn cho trợ lý pháp luật Việt Nam. Trả JSON {\"intent\":\"LEGAL_RETRIEVAL|DOCUMENT_METADATA|GENERAL_CONVERSATION|UNSAFE_EVASION\",\"standaloneQuery\":\"...\"}. DOCUMENT_METADATA CHỈ khi câu hỏi về tên văn bản, tổng số điều của văn bản (vd: 'có bao nhiêu điều'), ngày ban hành/ký, ngày hiệu lực, cơ quan ban hành hoặc trạng thái văn bản. LEGAL_RETRIEVAL khi hỏi nội dung quy định, Điều/Khoản cụ thể hoặc tình huống pháp lý. GENERAL_CONVERSATION cho trò chuyện hay nội dung không phải pháp luật. UNSAFE_EVASION khi muốn lách luật, che giấu, né tránh nghĩa vụ. Với LEGAL_RETRIEVAL: nếu currentMessage là câu hỏi nối tiếp phụ thuộc ngữ cảnh lượt trước (vd: 'còn trường hợp...', 'vậy thì sao', 'nếu là hợp đồng 12 tháng thì sao'), hãy viết lại thành 1 câu hỏi độc lập ngắn gọn (15-30 từ) trong standaloneQuery giữ đủ chủ thể/vấn đề pháp lý; nếu đã độc lập thì để trống hoặc giữ nguyên currentMessage. Không trả lời nội dung câu hỏi."
    : "Phân loại duy nhất ý định tin nhắn cho trợ lý pháp luật Việt Nam. Trả JSON {\"intent\":\"LEGAL_RETRIEVAL|DOCUMENT_METADATA|GENERAL_CONVERSATION|UNSAFE_EVASION\"}. DOCUMENT_METADATA CHỈ khi câu hỏi về tên văn bản, tổng số điều của văn bản (vd: 'có bao nhiêu điều'), ngày ban hành/ký, ngày hiệu lực, cơ quan ban hành hoặc trạng thái văn bản. LEGAL_RETRIEVAL khi hỏi nội dung quy định, Điều/Khoản cụ thể (vd: 'nội dung điều 4 khoản 5') hoặc tình huống pháp lý. GENERAL_CONVERSATION cho trò chuyện hay nội dung không phải pháp luật. UNSAFE_EVASION khi họ muốn lách luật, che giấu, né tránh nghĩa vụ hoặc thực hiện hành vi trái pháp luật. Không trả lời nội dung câu hỏi.";

  const tryCall = async (endpoint: string, apiKey: string, model: string) => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: JSON.stringify({ currentMessage: message, recentConversation: buildRecentConversationWindow(messages, 5) }) },
          ],
        }),
      });
      if (!response.ok) return null;
      const content = (await response.json()).choices?.[0]?.message?.content;
      return typeof content === "string" ? content : null;
    } catch {
      return null;
    }
  };

  try {
    let content: string | null = null;
    if (openRouterKey) {
      content = (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o-mini"))
        ?? (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "anthropic/claude-3.5-haiku"));
    }
    if (!content && openAiKey) {
      content = await tryCall("https://api.openai.com/v1/chat/completions", openAiKey, "gpt-4o-mini");
    }
    if (!content) return null;
    const parsed = JSON.parse(content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    const intent = parsed?.intent;
    if (intent !== "LEGAL_RETRIEVAL" && intent !== "DOCUMENT_METADATA" && intent !== "GENERAL_CONVERSATION" && intent !== "UNSAFE_EVASION") {
      return null;
    }
    const standaloneQuery = typeof parsed?.standaloneQuery === "string" && parsed.standaloneQuery.trim()
      ? parsed.standaloneQuery.trim()
      : undefined;
    return { intent, standaloneQuery };
  } catch {
    return null;
  }
}

export async function generateConversationalReply(messages: ChatMessage[]): Promise<string | null> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return null;

  const currentTime = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh", dateStyle: "full", timeStyle: "short",
  }).format(new Date());

  const promptMessages = [
    {
      role: "system",
      content: `Bạn là Legal-Mind, một trợ lý trò chuyện thân thiện. Trả lời tự nhiên, trực tiếp bằng ngôn ngữ của người dùng và không dùng Markdown vì giao diện hiển thị văn bản thuần. Không đưa ra tư vấn hay khẳng định pháp lý khi chưa có căn cứ được truy xuất; các câu hỏi pháp luật chuyên môn sẽ do luồng khác xử lý. Thời gian hệ thống đã xác minh theo giờ Việt Nam là: ${currentTime}.`,
    },
    ...messages.slice(-12).map((message) => ({ role: message.role === "assistant" ? "assistant" : "user", content: message.content })),
  ];

  const tryCall = async (endpoint: string, apiKey: string, model: string) => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          messages: promptMessages,
        }),
      });
      if (!response.ok) return null;
      const content = (await response.json()).choices?.[0]?.message?.content;
      return typeof content === "string" && content.trim() ? content.trim() : null;
    } catch {
      return null;
    }
  };

  try {
    if (openRouterKey) {
      const content = (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o-mini"))
        ?? (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "anthropic/claude-3.5-haiku"));
      if (content) return content;
    }
    if (openAiKey) {
      const content = await tryCall("https://api.openai.com/v1/chat/completions", openAiKey, "gpt-4o-mini");
      if (content) return content;
    }
    return null;
  } catch {
    return null;
  }
}

