import { getServerEnv } from "@legal-mind/env";
import type { Citation, ScenarioAnalysisResult } from "@legal-mind/legal-schemas";
import { ScenarioAnalysisResultSchema } from "@legal-mind/legal-schemas";
import type { ScenarioDecomposition } from "./scenario-decomposer";
import {
  extractNumbers,
  normalizeVietnameseSourceText,
  normalizeVietnameseText,
  splitQuoteParts,
} from "../../lib/text-normalization";

const SYSTEM_IRAC_PROMPT = `
Bạn là Cố vấn Pháp lý Cấp cao chuyên sâu về Hệ thống Pháp luật Việt Nam.
Nhiệm vụ của bạn là phân tích một tình huống/tranh chấp thực tế theo phương pháp IRAC (Issue - Rule - Application - Conclusion) dựa trên các căn cứ pháp lý được truy xuất.

CÁC NGUYÊN TẮC BẮT BUỘC:
1. Dựa trên các đoạn nguồn (sources) được cung cấp và dữ kiện tình huống. Tuyệt đối không viện dẫn điều luật không có trong nguồn.
   - Chỉ chọn và áp dụng các điều luật thực sự đúng đối tượng, đúng hành vi và đúng tính chất lỗi (VD: không gán ghép điều luật về "vũ khí quân dụng" hoặc "cố ý gây thương tích" cho hành vi vô ý gây thương tích bằng súng săn tự chế). Nếu một ý hỏi chưa có đúng điều luật điều chỉnh trực tiếp trong retrievedLegalSources, hãy nêu rõ phạm vi nguồn hiện có thay vì ép dùng điều luật không liên quan.
2. Với mỗi căn cứ luật (legalBases):
   - Phải sao chép chính xác citationId từ retrievedLegalSources (chuỗi UUID/ID đầy đủ), không ghi số Điều vào citationId.
   - Quote phải được trích nguyên văn hoặc là chuỗi liên tục từ sourceText của Điều luật đó.
   - Nêu nguyên tắc/nội dung cốt lõi của Điều luật (keyPrinciple).
3. Trong phần Phân tích chuyên sâu (detailedAnalysis):
   - issue: Nêu rõ các câu hỏi pháp lý then chốt cần giải quyết (VD: Tội danh gì? Có phải chịu trách nhiệm hình sự/dân sự/hành chính không? Ai chịu trách nhiệm? Có quyền yêu cầu bồi thường không?).
   - ruleApplication: Viết phân tích chuyên sâu, mạch lạc và có cấu trúc phân tầng rõ ràng (dùng tiêu đề mục đánh số và gạch đầu dòng "- **Tiêu đề:** ..." để dễ đọc):
     + Tách riêng từng vấn đề / từng giả thiết trong câu hỏi thành các mục đánh số ("1. ...", "2. ...").
     + Trong mỗi mục, lập luận đầy đủ theo 3 lớp:
       * **Cơ sở pháp lý & điều kiện cấu thành:** Nêu rõ điều luật áp dụng, ngưỡng định lượng (VD: tỷ lệ thương tật từ 31% trở lên, mức thiệt hại tối thiểu...) hoặc yếu tố bắt buộc của quy phạm trong retrievedLegalSources.
       * **Đối chiếu từng tình tiết thực tế:** Bóc tách chi tiết từng dữ kiện trong tình huống để chứng minh:
         - Mặt chủ quan / Tính chất lỗi (cố ý trực tiếp/gián tiếp hay vô ý vì quá tự tin/cẩu thả; chỉ rõ tình tiết nào thể hiện sự nhận thức, quy ước phòng ngừa, phán đoán chủ quan...).
         - Hành vi, hậu quả và mối quan hệ nhân quả trực tiếp.
         - Tình tiết giảm nhẹ/tăng nặng hoặc loại trừ trách nhiệm (VD: hành động cứu chữa/khắc phục hậu quả, sự kiện bất khả kháng, lỗi hỗn hợp... và nêu rõ nó có làm thay đổi tội danh/trách nhiệm hay chỉ là tình tiết giảm nhẹ).
         - Nếu là dân sự/lao động/thương mại: phân tích quyền & nghĩa vụ hợp đồng, thời điểm chuyển rủi ro, trách nhiệm thông qua bên thứ ba, bồi thường thiệt hại.
       * **Lưu ý mở rộng có điều kiện (nếu có):** Với các tình tiết cần xác minh thêm (VD: giám định công cụ/phương tiện là vũ khí quân dụng hay thông thường, hợp đồng có thỏa thuận khác không...), nêu rõ các khả năng pháp lý tương ứng nếu có căn cứ trong nguồn hoặc ghi rõ cần xác minh thêm.
   - conclusion: Khẳng định rõ ràng kết luận pháp lý cho từng tình huống/giả thiết (VD: Tội danh cụ thể theo Điều/Khoản nào? Có hay không có trách nhiệm hình sự/dân sự? Bên nào có quyền yêu cầu, bên nào có nghĩa vụ bồi thường?).
   - penalties: Nêu rõ hình phạt hoặc chế tài pháp lý phải chịu (nếu có) tương ứng với từng trường hợp/giả thiết trong kết luận:
     + Đối với Hình sự: nêu rõ khung hình phạt chính (phạt tù, cải tạo không giam giữ, phạt tiền...), hình phạt bổ sung (nếu có) theo đúng Khoản/Điều luật trong retrievedLegalSources.
     + Đối với Hành chính/Dân sự/Lao động: nêu rõ mức phạt tiền, biện pháp khắc phục hậu quả, hoặc nghĩa vụ bồi thường thiệt hại, bồi hoàn (nếu có).
     + Chỉ nêu mức phạt/khung hình phạt có căn cứ từ retrievedLegalSources; nếu nguồn luật chưa thể hiện đầy đủ khung hình phạt của khoản áp dụng thì nêu rõ theo phần đã trích dẫn (không tự bịa con số). Nếu tình huống không phát sinh hình phạt/chế tài thì để chuỗi rỗng "".
   - recommendations: 3-4 khuyến nghị hành động thực tế cho các bên (VD: hợp tác điều tra, bảo vệ quyền lợi hợp pháp, lập biên bản hiện trạng, đàm phán bồi thường...).

Trả về kết quả dưới định dạng JSON duy nhất tuân thủ cấu trúc sau:
{
  "factSummary": {
    "parties": [{"name": "string", "role": "string", "description": "string"}],
    "keyEvents": ["string"],
    "coreDispute": "string"
  },
  "legalBases": [
    {
      "citationId": "string",
      "documentTitle": "string",
      "articleNumber": number,
      "articleTitle": "string",
      "clauseNumber": number,
      "keyPrinciple": "string",
      "quote": "string"
    }
  ],
  "detailedAnalysis": {
    "issue": "string",
    "ruleApplication": "string",
    "conclusion": "string",
    "penalties": "string",
    "recommendations": ["string"]
  }
}
`.trim();

function safeParseJson(raw: string): unknown {
  const unfenced = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(unfenced);
  } catch {
    const objectStart = unfenced.indexOf("{");
    const objectEnd = unfenced.lastIndexOf("}");
    if (objectStart >= 0 && objectEnd > objectStart) {
      return JSON.parse(unfenced.slice(objectStart, objectEnd + 1));
    }
    throw new Error("Cannot find JSON object in response");
  }
}

function quoteMatchesCitation(quote: string, citation: Citation): boolean {
  const normSource = normalizeVietnameseSourceText(citation.contentSnippet);
  const parts = splitQuoteParts(quote);
  if (parts.length > 0) {
    return parts.every((part) => normSource.includes(normalizeVietnameseSourceText(part)));
  }
  const normQuote = normalizeVietnameseSourceText(quote);
  return normQuote.length >= 8 && normSource.includes(normQuote);
}

function resolveCitationForBase(
  base: ScenarioAnalysisResult["legalBases"][number],
  citations: Citation[],
  citationsById: Map<string, Citation>
): Citation | undefined {
  if (base.citationId) {
    const exact = citationsById.get(base.citationId);
    if (exact) return exact;
  }

  if (base.quote?.trim()) {
    const byQuote = citations.find((c) => quoteMatchesCitation(base.quote!, c));
    if (byQuote) return byQuote;
  }

  if (base.articleNumber) {
    const normDocTitle = base.documentTitle ? normalizeVietnameseText(base.documentTitle) : "";
    const candidates = citations.filter((c) => c.articleNumber === base.articleNumber);
    if (candidates.length === 0) return undefined;

    const withClause = base.clauseNumber !== undefined
      ? candidates.filter((c) => c.clauseNumber === String(base.clauseNumber))
      : candidates;
    const pool = withClause.length > 0 ? withClause : candidates;

    if (normDocTitle) {
      const byDoc = pool.find((c) => normalizeVietnameseText(c.documentTitle).includes(normDocTitle) || normDocTitle.includes(normalizeVietnameseText(c.documentTitle)));
      if (byDoc) return byDoc;
    }

    if (pool.length === 1) return pool[0];
  }

  return undefined;
}

function collectAllowedNumbers(citations: Citation[], userScenario: string): Set<string> {
  const allowed = extractNumbers(userScenario);
  for (const c of citations) {
    allowed.add(String(c.articleNumber));
    if (c.clauseNumber !== undefined) {
      for (const n of extractNumbers(String(c.clauseNumber))) allowed.add(n);
    }
    for (const n of extractNumbers(`${c.documentTitle} ${c.documentCode} ${c.effectiveDate ?? ""} ${c.issuedDate ?? ""} ${c.contentSnippet}`)) {
      allowed.add(n);
    }
  }
  return allowed;
}

function findUnsupportedNumbers(text: string, allowedNumbers: Set<string>): string[] {
  const withoutListMarkers = text.replace(/(?:^|\n)\s*\d+[.)]\s+/g, "\n");
  const unsupported: string[] = [];
  for (const num of extractNumbers(withoutListMarkers)) {
    const normalizedNum = !Number.isNaN(Number(num)) ? String(Number(num)) : num;
    if (!allowedNumbers.has(num) && !allowedNumbers.has(normalizedNum)) {
      unsupported.push(num);
    }
  }
  return unsupported;
}

export function validateIRACResult(
  result: ScenarioAnalysisResult,
  citations: Citation[],
  userScenario = ""
): { isValid: boolean; reason?: string } {
  const citationsById = new Map(citations.map((c) => [c.id, c]));
  const validBases: ScenarioAnalysisResult["legalBases"] = [];

  for (const base of result.legalBases) {
    let citation = resolveCitationForBase(base, citations, citationsById);
    if (!citation) {
      console.warn(`IRAC dropped ungrounded citation: ${base.citationId ?? ""} (Art ${base.articleNumber})`);
      continue;
    }

    if (base.quote?.trim() && !quoteMatchesCitation(base.quote, citation)) {
      const betterMatch = citations.find((c) => quoteMatchesCitation(base.quote!, c));
      if (betterMatch) {
        citation = betterMatch;
      } else {
        return {
          isValid: false,
          reason: `Trích dẫn (quote) cho Điều ${citation.articleNumber} không khớp nguyên văn với nguồn truy xuất.`,
        };
      }
    }

    // Sync canonical metadata from the verified retrieved citation
    base.citationId = citation.id;
    base.documentTitle = citation.documentTitle;
    base.articleNumber = citation.articleNumber;
    if (citation.articleTitle) {
      base.articleTitle = citation.articleTitle;
    }

    validBases.push(base);
  }

  result.legalBases = validBases;
  if (citations.length > 0 && validBases.length === 0) {
    return { isValid: false, reason: "Không có căn cứ pháp lý nào khớp với nguồn truy xuất." };
  }

  if (!result.detailedAnalysis.conclusion.trim() || !result.detailedAnalysis.ruleApplication.trim()) {
    return { isValid: false, reason: "Phần lập luận và kết luận không được để trống" };
  }

  const allowedNumbers = collectAllowedNumbers(citations, userScenario);
  const penaltiesText = result.detailedAnalysis.penalties?.trim() ?? "";
  if (penaltiesText) {
    const unsupportedPenaltyNums = findUnsupportedNumbers(penaltiesText, allowedNumbers);
    if (unsupportedPenaltyNums.length > 0) {
      return {
        isValid: false,
        reason: `Phần hình phạt/chế tài chứa số liệu không có trong nguồn truy xuất: ${unsupportedPenaltyNums.join(", ")}`,
      };
    }
  }

  const unsupportedConclusionNums = findUnsupportedNumbers(result.detailedAnalysis.conclusion, allowedNumbers);
  if (unsupportedConclusionNums.length > 0) {
    return {
      isValid: false,
      reason: `Phần kết luận chứa số liệu không có trong nguồn truy xuất: ${unsupportedConclusionNums.join(", ")}`,
    };
  }

  return { isValid: true };
}

export function buildMarkdownFromIRAC(result: ScenarioAnalysisResult): string {
  const { factSummary, legalBases, detailedAnalysis } = result;

  const partiesText = factSummary.parties
    .map((p) => `- **${p.name}** (${p.role}): ${p.description || ""}`)
    .join("\n");

  const eventsText = factSummary.keyEvents
    .map((e, idx) => `${idx + 1}. ${e}`)
    .join("\n");

  const rulesText = legalBases
    .map(
      (b) =>
        `- **Điều ${b.articleNumber}: ${b.articleTitle}** (${b.documentTitle}):\n  *${b.keyPrinciple}*${
          b.quote ? `\n  > Trích dẫn: "${b.quote}"` : ""
        }`
    )
    .join("\n\n");

  const recsText = detailedAnalysis.recommendations
    .map((r, idx) => `${idx + 1}. ${r}`)
    .join("\n");

  const penaltiesSection = detailedAnalysis.penalties?.trim()
    ? `\n\n**4. Hình phạt / Chế tài phải chịu (nếu có):**\n${detailedAnalysis.penalties.trim()}`
    : "";

  return [
    `### 📌 Tóm tắt sự kiện & Tranh chấp\n**Vấn đề cốt lõi:** ${factSummary.coreDispute}\n\n**Các chủ thể:**\n${partiesText}\n\n**Diễn biến chính:**\n${eventsText}`,
    `### 📜 Căn cứ pháp lý áp dụng\n${rulesText}`,
    `### ⚖️ Phân tích pháp lý chuyên sâu (IRAC)\n**1. Vấn đề pháp lý:**\n${detailedAnalysis.issue}\n\n**2. Đánh giá & Áp dụng quy định:**\n${detailedAnalysis.ruleApplication}\n\n**3. Kết luận pháp lý:**\n${detailedAnalysis.conclusion}${penaltiesSection}`,
    `### 💡 Khuyến nghị hướng xử lý\n${recsText}`,
  ].join("\n\n---\n\n");
}

export async function generateIRACAnalysis({
  message,
  decomposition,
  citations,
}: {
  message: string;
  decomposition: ScenarioDecomposition;
  citations: Citation[];
}): Promise<{ result: ScenarioAnalysisResult; replyMarkdown: string } | null> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return null;

  const sourcesPayload = citations.map((c) => ({
    citationId: c.id,
    documentTitle: c.documentTitle,
    documentCode: c.documentCode,
    articleNumber: c.articleNumber,
    articleTitle: c.articleTitle,
    clauseNumber: c.clauseNumber,
    status: c.status,
    sourceText: c.contentSnippet,
  }));

  const userPrompt = JSON.stringify({
    userScenario: message,
    factDecomposition: {
      parties: decomposition.parties,
      keyEvents: decomposition.keyEvents,
      coreDispute: decomposition.coreDispute,
    },
    retrievedLegalSources: sourcesPayload,
  });

  const baseMessages = [
    { role: "system", content: SYSTEM_IRAC_PROMPT },
    { role: "user", content: userPrompt },
  ];

  const tryCall = async (
    endpoint: string,
    apiKey: string,
    model: string,
    requestMessages: Array<{ role: string; content: string }>
  ) => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: requestMessages,
        }),
      });

      if (!response.ok) {
        console.warn(`IRAC reasoner attempt failed (${endpoint}, ${response.status}): ${(await response.text()).slice(0, 300)}`);
        return null;
      }

      const payload = await response.json();
      const rawContent = payload.choices?.[0]?.message?.content;
      return typeof rawContent === "string" ? rawContent : null;
    } catch (err) {
      console.warn(`IRAC reasoner attempt error (${endpoint}):`, err);
      return null;
    }
  };

  const requestCompletion = async (requestMessages: Array<{ role: string; content: string }>) => {
    if (openRouterKey) {
      const content = (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o", requestMessages))
        ?? (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o-mini", requestMessages));
      if (content) return content;
    }
    if (openAiKey) {
      const content = await tryCall("https://api.openai.com/v1/chat/completions", openAiKey, "gpt-4o", requestMessages);
      if (content) return content;
    }
    return null;
  };

  const parseAndValidate = (rawContent: string): { result?: ScenarioAnalysisResult; reason: string } => {
    try {
      const parsedJson = safeParseJson(rawContent);
      const parsed = ScenarioAnalysisResultSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return { reason: `Lỗi cấu trúc JSON: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}` };
      }
      const validation = validateIRACResult(parsed.data, citations, message);
      if (!validation.isValid) {
        return { reason: validation.reason ?? "Kiểm tra căn cứ/quote thất bại" };
      }
      return { result: parsed.data, reason: "ok" };
    } catch (err) {
      return { reason: err instanceof Error ? err.message : "JSON không hợp lệ" };
    }
  };

  try {
    const firstRaw = await requestCompletion(baseMessages);
    if (!firstRaw) return null;

    const firstAttempt = parseAndValidate(firstRaw);
    if (firstAttempt.result) {
      return {
        result: firstAttempt.result,
        replyMarkdown: buildMarkdownFromIRAC(firstAttempt.result),
      };
    }

    console.warn(`IRAC first attempt rejected (${firstAttempt.reason}); running 1-shot repair.`);
    const repairedRaw = await requestCompletion([
      ...baseMessages,
      {
        role: "user",
        content: JSON.stringify({
          correction: `Kết quả trước bị từ chối vì: ${firstAttempt.reason}. Hãy sửa lại JSON IRAC: mỗi legalBase phải dùng đúng citationId trong retrievedLegalSources, quote phải trích nguyên văn chính xác từ sourceText của citation đó, và không đưa số liệu/mức phạt không có trong nguồn.`,
          previousOutput: firstRaw,
        }),
      },
    ]);
    if (!repairedRaw) return null;

    const repairedAttempt = parseAndValidate(repairedRaw);
    if (!repairedAttempt.result) {
      console.warn(`IRAC repaired attempt rejected (${repairedAttempt.reason}).`);
      return null;
    }

    return {
      result: repairedAttempt.result,
      replyMarkdown: buildMarkdownFromIRAC(repairedAttempt.result),
    };
  } catch (error) {
    console.error("IRAC generation error:", error);
    return null;
  }
}

