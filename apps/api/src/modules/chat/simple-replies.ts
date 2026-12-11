import { stripVietnameseDiacritics } from "../../lib/text-normalization";

/** Only match complete, simple messages so a greeting never hides a legal question. */
export function getSimpleReply(message: string): string | null {
  const text = stripVietnameseDiacritics(message).replace(/^[\s.,!?…]+|[\s.,!?…]+$/g, "");
  if (/^(hi|hello|hey|chao|xin chao|chao ban|xin chao ban|chao legal mind)$/.test(text)) {
    return "Chào bạn! Tôi là Legal Mind, trợ lý hỗ trợ tra cứu pháp luật Việt Nam. Bạn muốn tìm hiểu vấn đề gì?";
  }
  if (/^(ban la ai|ban la gi|legal mind la ai|legal mind la gi)$/.test(text)) {
    return "Tôi là Legal Mind, trợ lý hỗ trợ tra cứu pháp luật Việt Nam. Bạn muốn tìm hiểu vấn đề pháp lý nào?";
  }
  if (/^(cam on|cam on ban|xin cam on|thanks|thank you)$/.test(text)) {
    return "Rất vui được hỗ trợ bạn! Nếu có câu hỏi pháp lý khác, bạn cứ hỏi nhé.";
  }
  return null;
}
