import { getServerEnv } from "@legal-mind/env";
import { normalizeVietnameseText } from "../../lib/text-normalization";

export type DocumentMetadata = {
  documentTitle: string;
  articleCount: number;
  issuedDate: string;
  effectiveDate: string;
  status: string;
  issuingAuthority: string | null;
};

function formatVietnameseDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : isoDate;
}

export function answerDocumentDateQuestion(message: string, document: DocumentMetadata): string | null {
  const question = normalizeVietnameseText(message);
  const asksIssuedDate = /(ngày ban hành|ban hành ngày nào|ban hành khi nào|được ban hành khi nào|ngày ký|ký ngày nào|ký khi nào)/.test(question);
  const asksEffectiveDate = /(ngày có hiệu lực|có hiệu lực khi nào|hiệu lực khi nào|hiệu lực từ ngày|thi hành từ ngày)/.test(question);
  if (!asksIssuedDate && !asksEffectiveDate) return null;

  if (asksIssuedDate) {
    if (!document.issuedDate) return `Kho dữ liệu chưa ghi nhận ngày ban hành của ${document.documentTitle}.`;
    const effectiveDate = document.effectiveDate
      ? ` Ngày có hiệu lực là ${formatVietnameseDate(document.effectiveDate)}.`
      : " Ngày có hiệu lực chưa được ghi nhận trong kho.";
    return `${document.documentTitle} được ban hành ngày ${formatVietnameseDate(document.issuedDate)}.${effectiveDate}`;
  }

  if (!document.effectiveDate) return `Kho dữ liệu chưa ghi nhận ngày có hiệu lực của ${document.documentTitle}.`;
  const issuedDate = document.issuedDate
    ? ` Văn bản được ban hành ngày ${formatVietnameseDate(document.issuedDate)}.`
    : " Ngày ban hành chưa được ghi nhận trong kho.";
  return `${document.documentTitle} có hiệu lực từ ngày ${formatVietnameseDate(document.effectiveDate)}.${issuedDate}`;
}

export function answerDocumentIssuingAuthorityQuestion(message: string, document: DocumentMetadata): string | null {
  const question = normalizeVietnameseText(message);
  if (!/(do ai ban hành|ai ban hành|cơ quan nào ban hành|đơn vị nào ban hành|cơ quan ban hành)/.test(question)) {
    return null;
  }

  const authorities: Record<string, string> = {
    QUOC_HOI: "Quốc hội",
    CHINH_PHU: "Chính phủ",
    TOA_AN_TOI_CAO: "Tòa án nhân dân tối cao",
  };
  const authority = document.issuingAuthority ? authorities[document.issuingAuthority] : undefined;
  return authority
    ? `${document.documentTitle} do ${authority} ban hành.`
    : `Kho dữ liệu chưa ghi nhận cơ quan ban hành của ${document.documentTitle}.`;
}

export function answerKnowledgeCoverageQuestion(message: string, documents: DocumentMetadata[]): string | null {
  const question = normalizeVietnameseText(message);
  const asksCoverage =
    /(những|các) (bộ luật|luật|văn bản).{0,60}(nào|gì|thông tin|đã nạp|để hỏi|có thể hỏi|hiện có|đang có|tra cứu|hỗ trợ)|(?:hiện có|đang có|tra cứu được|hỗ trợ).{0,30}(những|các)?\s*(bộ luật|luật|văn bản)\s*(nào|gì)|(phạm vi|danh sách|danh mục).{0,50}(có thể hỏi|có thể tra cứu|đã nạp|đang có|văn bản|bộ luật|luật)|(hệ thống|kho dữ liệu|kho luật).{0,50}(có những gì|đã nạp những gì|có những luật|có luật nào|gồm những)/.test(question);
  if (!asksCoverage) return null;

  if (documents.length === 0) {
    return "Hiện kho dữ liệu chưa có văn bản pháp luật nào được lập chỉ mục để tra cứu.";
  }

  const documentList = documents
    .map((document) => `- ${document.documentTitle}: ${document.articleCount} Điều có dữ liệu${document.status ? `; trạng thái ${document.status}` : ""}.`)
    .join("\n");
  return [
    `Hiện kho dữ liệu có ${documents.length} văn bản pháp luật được lập chỉ mục:`,
    documentList,
    "Bạn có thể hỏi về các Điều đã nêu hoặc mô tả tình huống để tra cứu nội dung liên quan. Phạm vi này chỉ phản ánh dữ liệu hiện có trong kho, không phải danh mục đầy đủ mọi văn bản pháp luật; câu trả lời sẽ phụ thuộc vào các đoạn nguồn truy xuất được cho từng câu hỏi.",
  ].join("\n");
}

export function findMentionedDocument(
  question: string,
  documents: DocumentMetadata[]
): DocumentMetadata | null {
  const ignoredTerms = new Set(["bộ", "luật", "năm", "bao", "nhiêu", "mấy", "điều", "có", "là"]);
  const questionTerms = new Set(
    normalizeVietnameseText(question).split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 1 && !ignoredTerms.has(term))
  );
  const matches = documents
    .map((document) => {
      const titleTerms = normalizeVietnameseText(document.documentTitle)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((term) => term.length > 1 && !ignoredTerms.has(term) && !/^\d+$/.test(term));
      return { document, matchedTerms: titleTerms.filter((term) => questionTerms.has(term)).length };
    })
    .filter(({ matchedTerms }) => matchedTerms >= 2)
    .sort((left, right) => right.matchedTerms - left.matchedTerms);
  return matches[0]?.document ?? null;
}

export async function generateDocumentMetadataReply(message: string, document: DocumentMetadata): Promise<string | null> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return null;

  const issuingAuthorityLabels: Record<string, string> = {
    QUOC_HOI: "Quốc hội",
    CHINH_PHU: "Chính phủ",
    TOA_AN_TOI_CAO: "Tòa án nhân dân tối cao",
  };
  const documentForPrompt = {
    ...document,
    issuingAuthority: document.issuingAuthority
      ? issuingAuthorityLabels[document.issuingAuthority] ?? document.issuingAuthority
      : null,
  };

  const promptMessages = [
    { role: "system", content: "Trả lời ngắn gọn câu hỏi về metadata văn bản, chỉ dùng dữ liệu JSON được cung cấp. Phân biệt issuedDate là ngày ban hành và effectiveDate là ngày bắt đầu có hiệu lực; không dùng ngày này thay cho ngày kia. Không thêm thông tin ngoài dữ liệu và không dùng Markdown." },
    { role: "user", content: JSON.stringify({ question: message, document: documentForPrompt }) },
  ];

  const tryCall = async (endpoint: string, apiKey: string, model: string) => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0,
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

