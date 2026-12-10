import { getServerEnv } from "@legal-mind/env";
import { ScenarioDecompositionSchema, type ScenarioDecomposition } from "@legal-mind/legal-schemas";

export { ScenarioDecompositionSchema, type ScenarioDecomposition };

const SYSTEM_DECOMPOSITION_PROMPT = `
Bạn là chuyên gia phân tích tình huống pháp lý Việt Nam.
Nhiệm vụ của bạn là đọc nội dung câu hỏi của người dùng và:
1. Xác định xem đây có phải là một tình huống/vụ việc/tranh chấp thực tế (case scenario) cần giải quyết hay không.
   - Tình huống thường có các chủ thể (A, B, C, anh X, công ty Y...), có diễn biến sự việc, hành vi và phát sinh mâu thuẫn/yêu cầu bồi thường/hỏi ai đúng ai sai/hỏi pháp luật quy định thế nào.
   - Nếu chỉ là câu hỏi tra cứu định nghĩa đơn giản (VD: "mức lương tối thiểu vùng là bao nhiêu?", "thời hạn hợp đồng thử việc tối đa là mấy tháng?"), hãy đặt isScenario = false.
2. Nếu là tình huống (isScenario = true):
   - parties: Liệt kê các chủ thể tham gia cùng vai trò pháp lý (VD: Bên bán, bên mua, người vận chuyển, người lao động...).
   - keyEvents: Tóm tắt 3-5 tình tiết sự kiện quan trọng nhất theo trình tự thời gian.
   - coreDispute: Tóm tắt ngắn gọn mâu thuẫn/yêu cầu cốt lõi (VD: "B yêu cầu A bồi thường thiệt hại bức tranh bị hư hỏng do vận chuyển gặp mưa").
   - subQueries: Tạo ra từ 2 đến 5 câu truy vấn chuẩn thuật ngữ pháp lý Việt Nam để tra cứu vào cơ sở dữ liệu Luật (tuyệt đối không dùng tên riêng A, B hay từ ngữ đời thường như "nhòe mực", "chở nhiều tranh", "săn thú", mà phải chuyển hóa thành các khái niệm pháp lý chính xác):
     + Phân tích kỹ **tính chất lỗi** (cố ý hay vô ý do nhầm lẫn/quá tự tin/cẩu thả) để dùng đúng thuật ngữ pháp lý (VD: "tội vô ý làm chết người", "tội vô ý gây thương tích hoặc gây tổn hại cho sức khỏe của người khác", "tỷ lệ tổn thương cơ thể từ 31% trở lên vô ý gây thương tích", thay vì viết chung chung "giết người" hay "chết người").
     + Bao phủ đầy đủ **từng giả thiết / câu hỏi trọng tâm** người dùng hỏi trước tiên (VD: giả thiết hậu quả chết người, giả thiết tỷ lệ thương tật cụ thể; hoặc đối với dân sự là "thời điểm chịu rủi ro hợp đồng mua bán", "thực hiện nghĩa vụ thông qua người thứ ba", "sự kiện bất khả kháng", "bồi thường thiệt hại"); có thể bổ sung 1 truy vấn về **nguyên tắc/khái niệm nền tảng** liên quan trực tiếp đến lập luận (VD: "lỗi vô ý vì quá tự tin vô ý do cẩu thả", "tình tiết giảm nhẹ tự nguyện khắc phục hậu quả"), và tránh dùng thuật ngữ gây nhiễu sang nhóm tội khác (như không gán "vũ khí quân dụng" cho súng săn tự chế).

Trả về kết quả dưới định dạng JSON duy nhất tuân thủ schema:
{
  "isScenario": boolean,
  "parties": [{"name": string, "role": string, "description": string}],
  "keyEvents": [string],
  "coreDispute": string,
  "subQueries": [string]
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

export async function decomposeScenario(
  message: string
): Promise<ScenarioDecomposition | null> {
  const env = getServerEnv();
  const openRouterKey = env.OPENROUTER_API_KEY;
  const openAiKey = env.OPENAI_API_KEY;
  if (!openRouterKey && !openAiKey) return null;

  const tryCall = async (endpoint: string, apiKey: string, model: string) => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_DECOMPOSITION_PROMPT },
            { role: "user", content: message },
          ],
        }),
      });

      if (!response.ok) {
        console.warn(`Decomposition attempt failed (${endpoint}, ${response.status}): ${(await response.text()).slice(0, 300)}`);
        return null;
      }

      const payload = await response.json();
      const rawContent = payload.choices?.[0]?.message?.content;
      return typeof rawContent === "string" ? rawContent : null;
    } catch (err) {
      console.warn(`Decomposition attempt error (${endpoint}):`, err);
      return null;
    }
  };

  try {
    let rawContent: string | null = null;
    if (openRouterKey) {
      rawContent = (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o-mini"))
        ?? (await tryCall("https://openrouter.ai/api/v1/chat/completions", openRouterKey, "openai/gpt-4o"));
    }
    if (!rawContent && openAiKey) {
      rawContent = await tryCall("https://api.openai.com/v1/chat/completions", openAiKey, "gpt-4o-mini");
    }
    if (!rawContent) return null;

    const parsed = safeParseJson(rawContent);
    const validated = ScenarioDecompositionSchema.safeParse(parsed);
    if (!validated.success) {
      console.warn("Decomposition schema validation failed:", validated.error.issues);
      return null;
    }

    return validated.data;
  } catch (error) {
    console.error("Scenario decomposition failed with error:", error);
    return null;
  }
}
