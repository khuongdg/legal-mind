import { describe, expect, test } from "bun:test";
import { LAY_LEGAL_MAPPINGS, matchesLayLegalMapping } from "./query-reformulator";

function hasHint(message: string, articleNumber: number, documentHint: string): boolean {
  return LAY_LEGAL_MAPPINGS.some((mapping) =>
    matchesLayLegalMapping(message, mapping) &&
    mapping.articleHints?.some((hint) => hint.articleNumber === articleNumber && hint.documentHint === documentHint)
  );
}

describe("Vietnamese lay language mappings", () => {
  test.each([
    ["Tôi muốn nghỉ việc thì phải báo công ty trước bao lâu?"],
    ["nghi viec thi phai bao truoc bao lau?"],
    ["nld nghi viec phai bao truoc bn ngay theo bllđ?"],
  ])("recognizes employee resignation: %s", (query) => {
    expect(hasHint(query, 35, "lao động")).toBe(true);
  });

  test.each([
    ["Tôi đặt cọc mua đất rồi người bán đổi ý"],
    ["dat coc mua dat, ben ban ko ban nua thi co doi lai coc dc ko?"],
  ])("recognizes deposits: %s", (query) => {
    expect(hasHint(query, 328, "dân sự")).toBe(true);
  });

  test.each([
    ["Điều kiện có hiệu lực của giao dịch dân sự là gì?"],
    ["dieu kien co hieu luc cua giao dich dan su la gi?"],
  ])("recognizes transaction validity conditions: %s", (query) => {
    expect(hasHint(query, 117, "dân sự")).toBe(true);
  });

  test("does not infer resignation or deposit from unrelated language", () => {
    expect(hasHint("Tôi muốn nghỉ hè và đi du lịch", 35, "lao động")).toBe(false);
    expect(hasHint("Cách làm bánh trong nồi đất", 328, "dân sự")).toBe(false);
    expect(hasHint("giao dịch dân sự vô hiệu vì bị lừa dối", 117, "dân sự")).toBe(false);
  });
});
