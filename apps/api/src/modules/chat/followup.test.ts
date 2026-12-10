import { describe, expect, test } from "bun:test";
import { resolveFollowUpQueryByRule } from "./service";
import { parseExplicitArticleQuery, type DocumentCatalogEntry } from "../rag/service";

const SAMPLE_CATALOG: DocumentCatalogEntry[] = [
  { id: "blds-2015", title: "Bộ luật Dân sự số 91/2015/QH13", codeNumber: "91/2015/QH13" },
  { id: "blld-2019", title: "Bộ luật Lao động số 45/2019/QH14", codeNumber: "45/2019/QH14" },
];

describe("resolveFollowUpQueryByRule", () => {
  test("inherits article and law from prior turn when user asks only for a clause", () => {
    const messages = [
      { role: "user", content: "Điều 468 Bộ luật Dân sự quy định về lãi suất thế nào?" },
      { role: "assistant", content: "Theo Điều 468 Bộ luật Dân sự số 91/2015/QH13..." },
      { role: "user", content: "Khoản 2 thì sao?" },
    ];

    const resolved = resolveFollowUpQueryByRule("Khoản 2 thì sao?", messages, SAMPLE_CATALOG);
    expect(resolved).toBe("Khoản 2 thì sao? (Điều 468 Bộ luật Dân sự số 91/2015/QH13)");

    const parsed = parseExplicitArticleQuery(resolved!, SAMPLE_CATALOG);
    expect(parsed).toEqual({
      articleNumber: 468,
      clauseNumber: "2",
      matchedDocumentIds: ["blds-2015"],
    });
  });

  test("inherits law title when user asks a follow-up article without naming the law", () => {
    const messages = [
      { role: "user", content: "Điều 468 Bộ luật Dân sự quy định gì?" },
      { role: "assistant", content: "..." },
      { role: "user", content: "Điều 469 thì sao?" },
    ];

    const resolved = resolveFollowUpQueryByRule("Điều 469 thì sao?", messages, SAMPLE_CATALOG);
    expect(resolved).toBe("Điều 469 thì sao? (Bộ luật Dân sự số 91/2015/QH13)");

    const parsed = parseExplicitArticleQuery(resolved!, SAMPLE_CATALOG);
    expect(parsed).toEqual({
      articleNumber: 469,
      clauseNumber: undefined,
      matchedDocumentIds: ["blds-2015"],
    });
  });

  test("returns null when current message already names a law or is single-turn", () => {
    const messages = [
      { role: "user", content: "Điều 468 Bộ luật Dân sự quy định gì?" },
      { role: "user", content: "Điều 35 Bộ luật Lao động quy định gì?" },
    ];
    expect(resolveFollowUpQueryByRule("Điều 35 Bộ luật Lao động quy định gì?", messages, SAMPLE_CATALOG)).toBeNull();
    expect(resolveFollowUpQueryByRule("Khoản 2 thì sao?", [{ role: "user", content: "Khoản 2 thì sao?" }], SAMPLE_CATALOG)).toBeNull();
  });

  test("preserves law/article context from early turns even after many intervening messages", () => {
    const messages = [
      { role: "user", content: "Điều 468 Bộ luật Dân sự quy định về lãi suất thế nào?" },
      { role: "assistant", content: "Nội dung chi tiết..." },
      { role: "user", content: "Cảm ơn bạn" },
      { role: "assistant", content: "Không có gì" },
      { role: "user", content: "Cho tôi hỏi thêm" },
      { role: "assistant", content: "Mời bạn hỏi" },
      { role: "user", content: "Vẫn về vấn đề đó nhé" },
      { role: "assistant", content: "Vâng" },
      { role: "user", content: "Nếu vay không có lãi thì sao" },
      { role: "assistant", content: "Tùy thỏa thuận" },
      { role: "user", content: "Khoản 2 thì sao?" },
    ];

    const resolved = resolveFollowUpQueryByRule("Khoản 2 thì sao?", messages, SAMPLE_CATALOG);
    expect(resolved).toBe("Khoản 2 thì sao? (Điều 468 Bộ luật Dân sự số 91/2015/QH13)");
  });
});

