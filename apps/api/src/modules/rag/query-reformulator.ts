import { getServerEnv } from "@legal-mind/env";
import { stripVietnameseDiacritics } from "../../lib/text-normalization";

export interface LayLegalMapping {
  patterns: RegExp[];
  legalQueries: string[];
  articleHints?: Array<{ documentHint?: string; articleNumber: number }>;
}

export const LAY_LEGAL_MAPPINGS: LayLegalMapping[] = [
  // 1. Năng lực nhận thức / làm chủ hành vi (Say rượu, ngáo đá, mất trí, lú lẫn...)
  {
    patterns: [
      /(?:không\s+làm\s+chủ\s+(?:được\s+)?hành\s+vi|mất\s+tự\s+chủ|không\s+tỉnh\s+táo)/i,
      /(?:say\s+rượu|say\s+bia|say\s+xỉn|ngáo\s+đá|say\s+thuốc)/i,
      /(?:mất\s+trí|lú\s+lẫn|tâm\s+thần|bị\s+điên|không\s+nhận\s+thức\s+được)/i,
    ],
    legalQueries: [
      "giao dịch dân sự vô hiệu do người xác lập không nhận thức và làm chủ được hành vi",
      "người có năng lực hành vi dân sự xác lập giao dịch vào đúng thời điểm không nhận thức và làm chủ được hành vi",
      "hợp đồng vô hiệu không nhận thức làm chủ hành vi",
      "người có khó khăn trong nhận thức làm chủ hành vi",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 128 },
      { documentHint: "dân sự", articleNumber: 132 },
      { documentHint: "dân sự", articleNumber: 407 },
    ],
  },

  // 2. Lừa dối, đe dọa, cưỡng ép, ép ký
  {
    patterns: [
      /(?:bị\s+lừa|lừa\s+dối|lừa\s+đảo\s+ký|bị\s+gài|gạt\s+tiền|lừa\s+ký\s+giấy)/i,
      /(?:bị\s+ép\s+ký|ép\s+buộc|bị\s+dọa|đe\s+dọa|cưỡng\s+ép|khống\s+chế)/i,
    ],
    legalQueries: [
      "giao dịch dân sự vô hiệu do bị lừa dối đe dọa cưỡng ép",
      "hợp đồng vô hiệu do bị lừa dối đe dọa cưỡng ép",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 127 },
      { documentHint: "dân sự", articleNumber: 132 },
      { documentHint: "dân sự", articleNumber: 407 },
    ],
  },

  // 3. Nhầm lẫn khi ký kết
  {
    patterns: [
      /(?:ký\s+nhầm|nhầm\s+lẫn|tưởng\s+nhầm|hiểu\s+nhầm|ghi\s+nhầm)/i,
    ],
    legalQueries: [
      "giao dịch dân sự vô hiệu do có sự nhầm lẫn",
      "hợp đồng vô hiệu do nhầm lẫn",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 126 },
      { documentHint: "dân sự", articleNumber: 407 },
    ],
  },

  // 4. Hợp đồng giả, ký khống, giả tạo trốn thuế/trốn nợ
  {
    patterns: [
      /(?:hợp\s+đồng\s+giả|ký\s+giả|giả\s+tạo|ký\s+khống|hai\s+giá|trốn\s+thuế|trốn\s+nợ)/i,
    ],
    legalQueries: [
      "giao dịch dân sự vô hiệu do giả tạo",
      "hợp đồng giả tạo che giấu giao dịch",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 124 },
      { documentHint: "dân sự", articleNumber: 407 },
    ],
  },

  // 5. Vi phạm điều cấm, hàng cấm, trái đạo đức
  {
    patterns: [
      /(?:phạm\s+pháp|hàng\s+cấm|buôn\s+hàng\s+cấm|trái\s+đạo\s+đức|bất\s+hợp\s+pháp)/i,
    ],
    legalQueries: [
      "giao dịch dân sự vô hiệu do vi phạm điều cấm của luật trái đạo đức xã hội",
      "hợp đồng vô hiệu do vi phạm điều cấm của luật",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 123 },
      { documentHint: "dân sự", articleNumber: 407 },
    ],
  },

  // Lãi suất vay tài sản
  {
    patterns: [
      /(?:lãi\s+suất|cho\s+vay|vay\s+tiền)/i,
    ],
    legalQueries: [
      "lãi suất vay theo thỏa thuận tối đa 20% một năm",
      "mức lãi suất vượt quá giới hạn không có hiệu lực",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 468 },
    ],
  },

  // Điều kiện có hiệu lực của giao dịch dân sự (khác với các trường hợp vô hiệu cụ thể).
  {
    patterns: [
      /(?:điều\s+kiện\s+(?:có\s+)?hiệu\s+lực\s+(?:của\s+)?giao\s+dịch\s+dân\s+sự)/i,
    ],
    legalQueries: ["điều kiện có hiệu lực của giao dịch dân sự"],
    articleHints: [{ documentHint: "dân sự", articleNumber: 117 }],
  },

  // 6. Viết tay, không công chứng, vi phạm hình thức
  {
    patterns: [
      /(?:giấy\s+viết\s+tay|hợp\s+đồng\s+viết\s+tay|không\s+công\s+chứng|thiếu\s+công\s+chứng|không\s+chứng\s+thực)/i,
    ],
    legalQueries: [
      "giao dịch dân sự vô hiệu do không tuân thủ quy định về hình thức",
      "hợp đồng không tuân thủ quy định về công chứng chứng thực",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 129 },
    ],
  },

  // 7. Hợp đồng vô hiệu nói chung
  {
    patterns: [
      /(?:hợp\s+đồng\s+vô\s+hiệu|hợp\s+đồng\s+bị\s+vô\s+hiệu|hủy\s+hợp\s+đồng|vô\s+hiệu\s+hóa\s+hợp\s+đồng)/i,
    ],
    legalQueries: [
      "hợp đồng vô hiệu quy định về giao dịch dân sự vô hiệu",
      "hậu quả pháp lý của giao dịch dân sự vô hiệu",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 407 },
      { documentHint: "dân sự", articleNumber: 131 },
    ],
  },

  // 8. Đất đai: Sổ đỏ, sổ hồng, mua bán đất, sang tên
  {
    patterns: [
      /(?:sổ\s+đỏ|sổ\s+hồng|sổ\s+trắng|đứng\s+tên\s+sổ|làm\s+sổ)/i,
      /(?:mua\s+bán\s+đất|bán\s+đất|mua\s+đất|sang\s+tên\s+đất|chuyển\s+nhượng\s+đất|cho\s+đất|tặng\s+đất)/i,
    ],
    legalQueries: [
      "giấy chứng nhận quyền sử dụng đất quyền sở hữu tài sản gắn liền với đất",
      "điều kiện thực hiện quyền chuyển nhượng quyền sử dụng đất",
      "hợp đồng chuyển nhượng quyền sử dụng đất",
    ],
    articleHints: [
      { documentHint: "đất đai", articleNumber: 45 },
      { documentHint: "đất đai", articleNumber: 138 },
    ],
  },

  // 9. Thu hồi đất, đền bù, giải tỏa
  {
    patterns: [
      /(?:thu\s+hồi\s+đất|giải\s+tỏa|đền\s+bù\s+đất|giá\s+đền\s+bù|bồi\s+thường\s+đất)/i,
    ],
    legalQueries: [
      "bồi thường hỗ trợ tái định cư khi nhà nước thu hồi đất",
      "điều kiện bồi thường về đất khi nhà nước thu hồi đất vì mục đích phát triển kinh tế xã hội",
    ],
  },

  // 10. Lao động: Đuổi việc, sa thải, cho thôi việc
  {
    patterns: [
      /(?:đuổi\s+việc|bị\s+đuổi|sa\s+thải|cho\s+thôi\s+việc|buộc\s+thôi\s+việc|đuổi\s+việc\s+vô\s+cớ)/i,
    ],
    legalQueries: [
      "đơn phương chấm dứt hợp đồng lao động",
      "xử lý kỷ luật lao động hình thức sa thải",
      "nghĩa vụ của người sử dụng lao động khi đơn phương chấm dứt hợp đồng lao động trái pháp luật",
    ],
    articleHints: [
      { documentHint: "lao động", articleNumber: 36 },
      { documentHint: "lao động", articleNumber: 41 },
      { documentHint: "lao động", articleNumber: 125 },
    ],
  },

  // 11. Lao động: Nghỉ việc, xin nghỉ, thời hạn báo trước
  {
    patterns: [
      /(?:nghỉ\s+việc|xin\s+nghỉ|nhảy\s+việc|bỏ\s+việc|thời\s+hạn\s+báo\s+trước|báo\s+trước\s+bao\s+nhiêu\s+ngày)/i,
    ],
    legalQueries: [
      "quyền đơn phương chấm dứt hợp đồng lao động của người lao động thời hạn báo trước",
      "nghĩa vụ của người lao động khi đơn phương chấm dứt hợp đồng lao động trái pháp luật",
    ],
    articleHints: [
      { documentHint: "lao động", articleNumber: 35 },
      { documentHint: "lao động", articleNumber: 40 },
    ],
  },

  // 12. Tiền lương, làm thêm giờ, tăng ca, thử việc
  {
    patterns: [
      /(?:tăng\s+ca|làm\s+thêm|làm\s+đêm|lương\s+làm\s+thêm|tiền\s+tăng\s+ca)/i,
    ],
    legalQueries: [
      "tiền lương làm thêm giờ làm việc vào ban đêm",
    ],
    articleHints: [
      { documentHint: "lao động", articleNumber: 98 },
    ],
  },
  {
    patterns: [
      /(?:thử\s+việc|lương\s+thử\s+việc|hợp\s+đồng\s+thử\s+việc)/i,
    ],
    legalQueries: [
      "thời gian thử việc",
      "tiền lương trong thời gian thử việc",
    ],
    articleHints: [
      { documentHint: "lao động", articleNumber: 25 },
      { documentHint: "lao động", articleNumber: 26 },
    ],
  },

  // 13. Đặt cọc, hủy cọc, bùng cọc
  {
    patterns: [
      /(?:đặt\s+cọc|tiền\s+cọc|hủy\s+cọc|bùng\s+cọc|mất\s+cọc|đền\s+cọc|phạt\s+cọc)/i,
    ],
    legalQueries: [
      "đặt cọc xử lý tài sản đặt cọc",
      "biện pháp bảo đảm thực hiện nghĩa vụ đặt cọc",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 328 },
    ],
  },

  // 14. Vay tiền, đòi nợ, quỵt nợ, cho vay nặng lãi
  {
    patterns: [
      /(?:cho\s+vay|vay\s+tiền|đòi\s+nợ|quỵt\s+nợ|nặng\s+lãi|lãi\s+cắt\s+cổ|lãi\s+suất\s+cao)/i,
    ],
    legalQueries: [
      "hợp đồng vay tài sản nghĩa vụ trả nợ của bên vay",
      "lãi suất vay trong hợp đồng vay tài sản",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 466 },
      { documentHint: "dân sự", articleNumber: 468 },
    ],
  },

  // 15. Bồi thường tai nạn, tông xe, đền bù
  {
    patterns: [
      /(?:tai\s+nạn|tông\s+xe|đâm\s+xe|bắt\s+đền|đền\s+bù|tiền\s+viện\s+phí|chó\s+cắn)/i,
    ],
    legalQueries: [
      "căn cứ phát sinh trách nhiệm bồi thường thiệt hại ngoài hợp đồng",
      "bồi thường thiệt hại do nguồn nguy hiểm cao độ",
      "bồi thường thiệt hại do súc vật gây ra",
    ],
    articleHints: [
      { documentHint: "dân sự", articleNumber: 584 },
      { documentHint: "dân sự", articleNumber: 601 },
      { documentHint: "dân sự", articleNumber: 603 },
    ],
  },

  // 16. Hình sự: miễn / không áp dụng / không thi hành án tử hình, chuyển chung thân
  {
    patterns: [
      /(?:miễn|tha|tránh|không\s+bị|không\s+áp\s+dụng|không\s+thi\s+hành|chuyển).*tử\s+hình|tử\s+hình.*(?:miễn|tha|chung\s+thân|thai|75\s+tuổi|3\/4|ba\s+phần\s+tư)/i,
    ],
    legalQueries: [
      "không áp dụng hình phạt tử hình",
      "không thi hành án tử hình chuyển thành tù chung thân",
    ],
    articleHints: [
      { documentHint: "hình sự", articleNumber: 40 },
    ],
  },

  // 17. Hình sự: miễn trách nhiệm hình sự, đầu thú, tự thú, hòa giải
  {
    patterns: [
      /(?:miễn\s+trách\s+nhiệm\s+hình\s+sự|đầu\s+thú|tự\s+thú|bãi\s+nại|hòa\s+giải\s+hình\s+sự)/i,
    ],
    legalQueries: [
      "căn cứ miễn trách nhiệm hình sự",
      "tình tiết giảm nhẹ trách nhiệm hình sự",
    ],
    articleHints: [
      { documentHint: "hình sự", articleNumber: 29 },
      { documentHint: "hình sự", articleNumber: 51 },
    ],
  },

  // 18. Hình sự: tuổi chịu trách nhiệm hình sự, vị thành niên phạm tội
  {
    patterns: [
      /(?:bao\s+nhiêu\s+tuổi\s+chịu\s+trách\s+nhiệm\s+hình\s+sự|dưới\s+18\s+tuổi\s+phạm\s+tội|vị\s+thành\s+niên\s+phạm\s+tội|14\s+tuổi\s+phạm\s+tội)/i,
    ],
    legalQueries: [
      "tuổi chịu trách nhiệm hình sự",
      "người từ đủ 14 tuổi đến dưới 16 tuổi chịu trách nhiệm hình sự",
    ],
    articleHints: [
      { documentHint: "hình sự", articleNumber: 12 },
    ],
  },
];

async function callLlmForLegalReformulation(query: string): Promise<string[]> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return [];

  const systemPrompt = `Bạn là trợ lý pháp lý chuyên nghiệp tại Việt Nam.
Nhiệm vụ: Phân tích câu hỏi của người dùng (có thể dùng từ ngữ đời thường, dân dã, thông tục) và chuyển hóa thành 2 đến 3 câu truy vấn ngắn gọn (mỗi câu 3-8 từ) chứa đúng THUẬT NGỮ PHÁP LÝ VIỆT NAM CHUẨN XÁC theo hệ thống pháp luật Việt Nam (Bộ luật Dân sự, Bộ luật Hình sự, Bộ luật Lao động, Luật Đất đai, Luật Thương mại, Luật Doanh nghiệp, Luật Quảng cáo...) để tra cứu vào cơ sở dữ liệu luật.
Ví dụ:
- "say rượu ký hợp đồng có bị hủy không" -> ["giao dịch dân sự vô hiệu do không nhận thức và làm chủ được hành vi", "hợp đồng vô hiệu"]
- "công ty đuổi việc không báo trước" -> ["người sử dụng lao động đơn phương chấm dứt hợp đồng lao động trái pháp luật", "thời hạn báo trước chấm dứt hợp đồng lao động"]
- "sổ đỏ một mình vợ đứng tên" -> ["giấy chứng nhận quyền sử dụng đất", "tài sản chung của vợ chồng"]
- "trường hợp được miễn tử hình" -> ["không áp dụng hình phạt tử hình", "không thi hành án tử hình"]
- "mở công ty cần giấy tờ gì" -> ["hồ sơ đăng ký doanh nghiệp", "đăng ký thành lập doanh nghiệp"]

Trả về duy nhất JSON đúng định dạng: {"queries": ["truy vấn pháp lý 1", "truy vấn pháp lý 2"]}`;

  const requestBody = {
    temperature: 0,
    max_tokens: 250,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: JSON.stringify({ question: query }) },
    ],
  };

  const tryCall = async (url: string, key: string, model: string) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...requestBody, model }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) return null;
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed.queries)) {
        return parsed.queries.filter((q: unknown): q is string => typeof q === "string" && q.trim().length > 0);
      }
      return null;
    } catch {
      return null;
    }
  };

  if (openRouterKey) {
    const res = (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o-mini"))
      ?? (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o"));
    if (res && res.length > 0) return res;
  }

  if (openAiKey) {
    const res = await tryCall("https://api.openai.com/v1/chat/completions", openAiKey, "gpt-4o-mini");
    if (res && res.length > 0) return res;
  }

  return [];
}

/** Match accented and unaccented Vietnamese using the same domain patterns. */
export function matchesLayLegalMapping(message: string, mapping: LayLegalMapping): boolean {
  const plainMessage = stripVietnameseDiacritics(message);
  return mapping.patterns.some((pattern) => {
    const decodedSource = pattern.source.replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    const plainPattern = new RegExp(stripVietnameseDiacritics(decodedSource), pattern.flags.replace(/[gy]/g, ""));
    return plainPattern.test(plainMessage);
  });
}

/**
 * Expand user query containing lay/everyday terminology into formal legal search queries.
 */
export async function expandLayQueryToLegalQueries(message: string): Promise<{
  queries: string[];
  articleHints: Array<{ documentHint?: string; articleNumber: number }>;
}> {
  const normMessage = message.trim();
  const matchedLegalQueries: string[] = [];
  const matchedArticleHints: Array<{ documentHint?: string; articleNumber: number }> = [];

  // 1. Rule-based lexical mapping (zero latency, 100% deterministic)
  for (const mapping of LAY_LEGAL_MAPPINGS) {
    const isMatched = matchesLayLegalMapping(normMessage, mapping);
    if (isMatched) {
      matchedLegalQueries.push(...mapping.legalQueries);
      if (mapping.articleHints) {
        matchedArticleHints.push(...mapping.articleHints);
      }
    }
  }

  // 2. Always expand everyday speech with LLM unless user already cited a specific Điều X
  let llmQueries: string[] = [];
  const hasExplicitArticle = /(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+\d+/iu.test(normMessage);
  if (!hasExplicitArticle && normMessage.split(/\s+/).length >= 2) {
    try {
      llmQueries = await callLlmForLegalReformulation(normMessage);
    } catch {
      // Fallback gracefully to rule-based queries
    }
  }

  // Combine and deduplicate queries
  const allQueries = [normMessage, ...matchedLegalQueries, ...llmQueries];
  const uniqueQueries: string[] = [];
  const seen = new Set<string>();

  for (const q of allQueries) {
    const cleaned = q.trim();
    const key = cleaned.toLowerCase();
    if (cleaned.length > 0 && !seen.has(key)) {
      seen.add(key);
      uniqueQueries.push(cleaned);
    }
    if (uniqueQueries.length >= 4) break; // Limit to top 4 search queries for performance
  }

  return {
    queries: uniqueQueries,
    articleHints: matchedArticleHints,
  };
}

/**
 * Nhận diện câu hỏi dạng liệt kê toàn bộ (vd: "Những tội danh có thể tử hình", "Các trường hợp nào...").
 */
export function isEnumerationQuery(query: string): boolean {
  const norm = query.normalize("NFC").toLocaleLowerCase("vi").trim();
  if (/(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+\d+/iu.test(norm)) return false;
  return /(?:những|các)\s+(?:tội\s+danh|tội\s+phạm|tội|trường\s+hợp|hành\s+vi|đối\s+tượng|hình\s+phạt)|(?:tội\s+danh\s+nào|tội\s+nào|trường\s+hợp\s+nào|đối\s+tượng\s+nào)/i.test(
    norm
  );
}

/**
 * Trích xuất cụm từ khóa cốt lõi từ câu hỏi liệt kê để truy vấn FTS toàn kho.
 */
export function extractEnumerationKeywordPhrase(query: string): string | null {
  const cleaned = query
    .normalize("NFC")
    .toLocaleLowerCase("vi")
    .replace(/[?!.,;:()"]/g, " ")
    .replace(
      /(?:^|(?<=[^\p{L}\p{N}]))(?:những|các|tội\s+danh|tội\s+phạm|tội|trường\s+hợp|hành\s+vi|đối\s+tượng|có\s+thể|nào|gì|bị|được|phải|là|xử\s+phạt|áp\s+dụng|hình\s+phạt|theo\s+luật|theo\s+quy\s+định|pháp\s+luật|hiện\s+nay|ở\s+việt\s+nam|việt\s+nam|bao\s+gồm)(?=$|[^\p{L}\p{N}])/giu,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 6 || cleaned.length < 4) return null;
  return cleaned;
}

/**
 * Extract cross-referenced article numbers from statutory text.
 * E.g. "từ Điều 123 đến Điều 133", "các điều 125, 126, 127, 128 và 129", "theo Điều 128"
 */
export function extractStatutoryCrossReferences(text: string): number[] {
  const referencedArticles = new Set<number>();

  // Pattern 1: Range "từ Điều X đến Điều Y"
  const rangeRegex = /(?:từ\s+[Đđ]iều|các\s+[Đđ]iều)\s+(\d+)\s+đến\s+(?:[Đđ]iều\s+)?(\d+)/gu;
  let match: RegExpExecArray | null;
  while ((match = rangeRegex.exec(text)) !== null) {
    const start = parseInt(match[1], 10);
    const end = parseInt(match[2], 10);
    if (!isNaN(start) && !isNaN(end) && end >= start && end - start <= 20) {
      for (let i = start; i <= end; i++) {
        referencedArticles.add(i);
      }
    }
  }

  // Pattern 2: Enumerated list "tại các điều 125, 126, 127, 128 và 129"
  const listRegex = /(?:các\s+[Đđ]iều|tại\s+các\s+[Đđ]iều)\s+(\d+(?:[,\s]+(?:và\s+)?\d+)+)/gu;
  while ((match = listRegex.exec(text)) !== null) {
    const nums = match[1].match(/\d+/g);
    if (nums) {
      nums.forEach((n) => referencedArticles.add(parseInt(n, 10)));
    }
  }

  // Pattern 3: Single reference "theo Điều X", "quy định tại Điều X", "áp dụng Điều X"
  const singleRegex = /(?:theo\s+[Đđ]iều|quy\s+định\s+tại\s+[Đđ]iều|áp\s+dụng\s+[Đđ]iều)\s+(\d+)/gu;
  while ((match = singleRegex.exec(text)) !== null) {
    const num = parseInt(match[1], 10);
    if (!isNaN(num) && num > 0) {
      referencedArticles.add(num);
    }
  }

  return Array.from(referencedArticles);
}

