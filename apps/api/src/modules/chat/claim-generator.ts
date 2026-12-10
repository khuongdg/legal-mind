import type { Citation } from "@legal-mind/legal-schemas";
import { getServerEnv } from "@legal-mind/env";
import { normalizeVietnameseText } from "../../lib/text-normalization";
import { validateGroundedAnswer, type GroundedClaim } from "./grounding";

export type GroundedClaimGenerator = (message: string, citations: Citation[]) => Promise<GroundedClaim[] | null>;

function buildArticleLookupIntro(message: string, citations: Citation[], claims: GroundedClaim[]): string | null {
  const norm = message.normalize("NFC").toLowerCase();
  const articleMatch = /(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+(\d+)(?:[^\p{L}\p{N}]|$)/iu.exec(norm);
  if (!articleMatch || citations.length === 0) return null;

  const firstClaimText = claims[0]?.text?.trim() ?? "";
  if (/^theo\s+(?:quy\s+định\s+tại\s+)?(?:điều|khoản)\b/i.test(firstClaimText)) {
    return null;
  }

  const articleNumber = parseInt(articleMatch[1], 10);
  const matchingCitation = citations.find((c) => c.articleNumber === articleNumber) || citations[0];
  if (!matchingCitation) return null;

  const docTitle = matchingCitation.documentTitle;
  const articleTitle = matchingCitation.articleTitle ? ` (${matchingCitation.articleTitle})` : "";
  const amendedNote = matchingCitation.amendedBy ? ` (được sửa đổi, bổ sung bởi ${matchingCitation.amendedBy})` : "";
  const clauseMatch = /(?:^|[^\p{L}\p{N}])(?:khoản|khoan)\s+(\d+[a-zđ]?)(?:[^\p{L}\p{N}]|$)/iu.exec(norm);
  const clauseNumber = clauseMatch ? clauseMatch[1] : undefined;

  if (clauseNumber) {
    return `Theo quy định tại Khoản ${clauseNumber} Điều ${articleNumber}${articleTitle} của ${docTitle}${amendedNote}, nội dung như sau:`;
  }
  return `Theo Điều ${articleNumber} ${docTitle}${articleTitle}${amendedNote}, nội dung được quy định như sau:`;
}

export function asksLegalComplianceQuestion(value: string): boolean {
  return /(phạm luật|phạm pháp|không hợp pháp|hợp pháp|vi phạm|được phép|không được phép|vượt quá|không vượt quá|có phạm|không phạm)/i.test(value);
}

export function renderGroundedClaims(claims: GroundedClaim[], message?: string, citations: Citation[] = []): string {
  const renderedClaims = claims.map((claim) => claim.text);
  const intro = message ? buildArticleLookupIntro(message, citations, claims) : null;
  return intro ? [intro, ...renderedClaims].join("\n\n") : renderedClaims.join("\n\n");
}

export function buildComplianceReply(message: string, claims: GroundedClaim[], citations: Citation[] = []): string {
  const question = normalizeVietnameseText(message);
  if (!asksLegalComplianceQuestion(question)) return renderGroundedClaims(claims, message, citations);
  return claims.map((claim) => claim.text).join("\n\n");
}

export function buildEvidenceOnlyReply(citations: Citation[], message?: string): string {
  const isCompliance = message ? asksLegalComplianceQuestion(normalizeVietnameseText(message)) : false;

  if (citations.length === 0) {
    if (isCompliance) {
      return "Chưa đủ căn cứ để kết luận có phạm luật hay không phạm luật. Trong các văn bản đã nạp, chưa tìm thấy căn cứ đủ liên quan để trả lời câu hỏi này. Có thể cần bổ sung văn bản thuộc lĩnh vực phù hợp.";
    }
    return "Trong các văn bản đã nạp, chưa tìm thấy căn cứ đủ liên quan để trả lời câu hỏi này. Có thể cần bổ sung văn bản thuộc lĩnh vực phù hợp.";
  }

  if (isCompliance) {
    return [
      "Kết luận: Chưa đủ căn cứ để kết luận có phạm luật hay không phạm luật.",
      "Chưa thể xác nhận phần diễn giải tự động từ các đoạn được truy xuất.",
      "Hãy mở căn cứ pháp lý trích dẫn bên dưới để đối chiếu nguyên văn.",
    ].join("\n\n");
  }

  return [
    "Dưới đây là các căn cứ pháp lý được trích xuất từ cơ sở dữ liệu liên quan đến câu hỏi của bạn.",
    "Chưa thể xác nhận phần diễn giải tự động từ các đoạn được truy xuất.",
    "Hãy mở căn cứ pháp lý trích dẫn bên dưới để đối chiếu nguyên văn.",
  ].join("\n\n");
}

export async function generateGroundedClaims(message: string, citations: Citation[]): Promise<GroundedClaim[] | null> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return null;

  const sources = citations.map((citation) => ({
    citationId: citation.id,
    documentTitle: citation.documentTitle,
    documentCode: citation.documentCode,
    articleNumber: citation.articleNumber,
    articleTitle: citation.articleTitle,
    clauseNumber: citation.clauseNumber,
    status: citation.status,
    effectiveDate: citation.effectiveDate,
    sourceText: citation.contentSnippet,
  }));

  try {
    const systemPrompt = "Bạn là trợ lý diễn giải pháp luật dựa trên truy xuất. Chỉ suy luận từ nguồn được cung cấp và dữ kiện trong câu hỏi; không giả định hoặc thêm dữ kiện. Trả JSON đúng dạng {\"claims\":[{\"text\":\"nhận định hoặc phần giải thích\",\"evidence\":[{\"citationId\":\"ID nguồn\",\"quote\":\"trích nguyên văn liên tục từ sourceText\"}]}]}. Mỗi nhận định phải gắn ít nhất một citationId hợp lệ và quote nguyên văn liên tục từ đúng một đoạn nguồn; quote bắt buộc phải là một đoạn văn bản copy chính xác từng từ từ sourceText, không được sửa đổi, thêm bớt từ hay tóm tắt; để tối ưu độ dài và đảm bảo phản hồi đầy đủ, mỗi quote chỉ cần trích 1 câu ngắn gọn tiêu biểu (từ 10 đến 30 từ) từ sourceText, tuyệt đối không copy toàn bộ cả đoạn văn dài vào quote; nếu viện dẫn các câu không liền nhau, đặt chúng thành các evidence riêng, không ghép thành một quote. Với câu hỏi có/không phạm luật, phải nói rõ hành vi được nêu có trái quy định hay không, hoặc chưa đủ căn cứ để xác định; diễn đạt tự nhiên, không bắt buộc mở đầu bằng 'Kết luận:' hoặc dùng nhãn cố định. Sau đó giải thích phần hành vi/tình tiết nào khớp hoặc không khớp với điều kiện, giới hạn, nghĩa vụ hay điều cấm trong nguồn, rồi nêu hệ quả pháp lý cụ thể mà nguồn quy định. Với câu hỏi tra cứu quy định hoặc nội dung một điều luật, hãy trình bày rõ ràng, đầy đủ TẤT CẢ các khoản, quyền, nghĩa vụ, điều kiện có trong các nguồn được cung cấp (từ Khoản đầu tiên đến Khoản cuối cùng, ví dụ từ Khoản 1 đến Khoản 16 nếu nguồn có 16 khoản; tuyệt đối không được tự ý bỏ qua bất kỳ khoản nào). Nếu nguồn quy định chế tài hành chính hoặc hình sự thì nêu đúng loại và mức chế tài kèm căn cứ; nếu nguồn truy xuất không quy định chế tài thì không suy đoán hay biến hệ quả dân sự (như phần vượt giới hạn không có hiệu lực) thành tiền phạt hoặc tội phạm, và nói rõ nguồn hiện có chỉ xác định hệ quả nào. Nếu nguồn chỉ quy định hệ quả cho một phần, không kết luận toàn bộ giao dịch trái luật hoặc khẳng định phần còn lại vẫn có hiệu lực khi nguồn không nói rõ.\n\nVề cách trình bày text của mỗi claim:\n- Trình bày trực quan, có cấu trúc rõ ràng, dễ nắm bắt nhanh, tránh viết dồn thành các đoạn văn thô dài dòng.\n- Sử dụng cú pháp **in đậm** cho các từ khóa quan trọng: mốc thời hạn (ví dụ: **ít nhất 45 ngày**, **ít nhất 30 ngày**, **ít nhất 03 ngày làm việc**), loại hợp đồng (ví dụ: **hợp đồng không xác định thời hạn**), hoặc các tình huống then chốt (ví dụ: **không cần báo trước**).\n- Khi liệt kê các trường hợp hoặc điều kiện, hãy chia thành các gạch đầu dòng '- ' trên từng dòng riêng biệt để người dùng dễ đọc và đối chiếu.\n- Với câu hỏi có nhiều phần (ví dụ: trường hợp cần báo trước và trường hợp không cần báo trước), hãy phân định rõ ràng từng phần.\n- Không mở đầu bằng các cụm từ máy móc như 'Diễn giải dựa trên các căn cứ...', 'Dưới đây là...', hãy trình bày một cách tự nhiên, chuyên nghiệp.\n\nKhông tự tính hiệu số, tỷ lệ, tiền phạt hay số liệu mới; chỉ nêu số có trong câu hỏi hoặc nguồn. Nếu nguồn chưa đủ để trả lời, nói rõ thiếu căn cứ nào và không đoán. Không đưa ra kết luận quá rộng. Nếu không thể diễn giải an toàn, trả {\"claims\":[]}.";
    const baseMessages = [
      { role: "system", content: `${systemPrompt} Phạm vi của nhãn kết luận phải gắn với đúng hành vi/phần bị ảnh hưởng, không hàm ý toàn bộ giao dịch vi phạm nếu nguồn không nói vậy. Mọi điều kiện ngoại lệ ảnh hưởng đến kết luận và được nêu trực tiếp trong nguồn (ví dụ câu bắt đầu bằng 'trừ trường hợp') bắt buộc phải được nhắc trong claim; nếu cần, trích ngắn điều kiện đó nguyên văn.` },
      { role: "user", content: JSON.stringify({ question: message, sources }) },
    ];

    const callApi = async (endpoint: string, apiKey: string, model: string, requestMessages: typeof baseMessages) => {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 8192,
            response_format: { type: "json_object" },
            messages: requestMessages,
          }),
        });

        if (!response.ok) {
          console.warn(`Legal explanation provider attempt failed (${endpoint}, ${response.status}): ${(await response.text()).slice(0, 300)}`);
          return null;
        }
        const payload = await response.json();
        const content = payload.choices?.[0]?.message?.content;
        return typeof content === "string" ? content : null;
      } catch (err) {
        console.warn(`Legal explanation provider attempt error (${endpoint}):`, err);
        return null;
      }
    };

    const requestCompletion = async (requestMessages: typeof baseMessages) => {
      if (openRouterKey) {
        const content = (await callApi("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o-mini", requestMessages))
          ?? (await callApi("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o", requestMessages));
        if (content) return content;
      }
      if (openAiKey) {
        const content = await callApi("https://api.openai.com/v1/chat/completions", openAiKey, "gpt-4o-mini", requestMessages);
        if (content) return content;
      }
      return null;
    };

    const validate = (content: string) => {
      let rejectionReason = "unknown";
      const claims = validateGroundedAnswer(content, message, citations, (reason) => {
        rejectionReason = reason;
      });
      return { claims, rejectionReason };
    };

    const firstContent = await requestCompletion(baseMessages);
    if (!firstContent) return null;
    const firstResult = validate(firstContent);
    if (firstResult.claims?.length) return firstResult.claims;

    const repairedContent = await requestCompletion([
      ...baseMessages,
      {
        role: "user",
        content: JSON.stringify({
          correction: `Câu trả lời trước bị từ chối do ${firstResult.rejectionReason}. Hãy viết lại JSON claims: mỗi quote phải là một chuỗi liên tục, chính xác từ sourceText; bỏ mọi số tự tính hoặc kết luận không được nguồn hỗ trợ; vẫn trả lời câu hỏi trực tiếp trong phạm vi căn cứ.`,
          previousOutput: firstContent,
        }),
      },
    ]);
    if (!repairedContent) return null;
    const repairedResult = validate(repairedContent);
    if (!repairedResult.claims?.length) {
      console.warn(`LLM claim validation rejected repaired response (${repairedResult.rejectionReason}); using source excerpts only.`);
      return null;
    }
    return repairedResult.claims;
  } catch (error) {
    console.error("Legal explanation provider request failed:", error);
    return null;
  }
}

