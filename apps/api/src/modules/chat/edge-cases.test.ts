import { describe, expect, test } from "bun:test";
import type { Citation, ScenarioAnalysisResult } from "@legal-mind/legal-schemas";
import { hasLexicalSupport } from "../rag/citation-mapper";
import { extractEnumerationKeywordPhrase, isEnumerationQuery } from "../rag/query-reformulator";
import { parseExplicitArticleQuery, type DocumentCatalogEntry } from "../rag/service";
import { renderGroundedClaims } from "./claim-generator";
import { validateGroundedAnswer } from "./grounding";
import { validateIRACResult } from "./irac-engine";

function makeCitation(overrides: Partial<Citation> = {}): Citation {
  return {
    id: "cit-1",
    documentId: "blds-2015",
    documentTitle: "Bộ luật Dân sự số 91/2015/QH13",
    documentCode: "91/2015/QH13",
    documentType: "BO_LUAT",
    articleNumber: 468,
    articleTitle: "Lãi suất",
    contentSnippet: "Trường hợp các bên có thỏa thuận về lãi suất thì lãi suất theo thỏa thuận không được vượt quá 20%/năm của khoản tiền vay.",
    status: "ACTIVE",
    issuedDate: "2015-11-24",
    effectiveDate: "2017-01-01",
    officialUrl: "https://vbpl.vn",
    relevanceScore: 0.9,
    ...overrides,
  };
}

describe("Chat & RAG Edge Cases", () => {
  test("hasLexicalSupport keeps 2-char Vietnamese legal terms and rejects out-of-corpus traps", () => {
    const deathPenaltyCit = makeCitation({
      id: "cit-blhs-40",
      documentId: "bo-luat-hinh-su-2015",
      documentTitle: "Bộ luật Hình sự số 100/2015/QH13",
      articleNumber: 40,
      articleTitle: "Tử hình",
      contentSnippet: "Tử hình là hình phạt đặc biệt chỉ áp dụng đối với người phạm tội đặc biệt nghiêm trọng.",
    });
    expect(hasLexicalSupport("Những tội danh có thể tử hình", deathPenaltyCit)).toBe(true);

    const enterpriseCit = makeCitation({
      id: "cit-ldn-216",
      documentId: "luat-doanh-nghiep-2020",
      documentTitle: "Luật Doanh nghiệp số 59/2020/QH14",
      articleNumber: 216,
      articleTitle: "Cơ quan đăng ký kinh doanh",
      contentSnippet: "Cơ quan đăng ký kinh doanh có nhiệm vụ giải quyết việc đăng ký doanh nghiệp cho chủ sở hữu.",
    });
    expect(
      hasLexicalSupport(
        "Thủ tục đăng ký nhãn hiệu hàng hóa tại Cục Sở hữu trí tuệ gồm những bước nào?",
        enterpriseCit
      )
    ).toBe(false);

    const civilProcCit = makeCitation({
      id: "cit-blttds-420",
      documentId: "bo-luat-to-tung-dan-su-2015",
      documentTitle: "Bộ luật Tố tụng dân sự số 92/2015/QH13",
      articleNumber: 420,
      articleTitle: "Áp dụng quy định",
      contentSnippet: "Tòa án áp dụng như quy định đối với giao dịch dân dụng thông thường.",
    });
    expect(
      hasLexicalSupport(
        "Quy trình cấp giấy phép khai thác tàu bay dân dụng như thế nào?",
        civilProcCit
      )
    ).toBe(false);
  });

  test("isEnumerationQuery and extractEnumerationKeywordPhrase handle list queries without matching explicit articles", () => {
    expect(isEnumerationQuery("Những tội danh có thể tử hình")).toBe(true);
    expect(extractEnumerationKeywordPhrase("Những tội danh có thể tử hình")).toBe("tử hình");

    expect(isEnumerationQuery("Các trường hợp nào chấm dứt hợp đồng lao động?")).toBe(true);
    expect(extractEnumerationKeywordPhrase("Các trường hợp nào chấm dứt hợp đồng lao động?")).toBe("chấm dứt hợp đồng lao động");

    expect(isEnumerationQuery("Điều 40 quy định gì về tử hình?")).toBe(false);
  });

  test("parseExplicitArticleQuery handles unaccented input and missing laws safely", () => {
    const catalog: DocumentCatalogEntry[] = [
      { id: "blds-2015", title: "Bộ luật Dân sự số 91/2015/QH13", codeNumber: "91/2015/QH13" },
      { id: "bo-luat-hang-hai-2015", title: "Bộ luật Hàng hải Việt Nam số 95/2015/QH13", codeNumber: "95/2015/QH13" },
    ];

    const unaccented = parseExplicitArticleQuery("dieu 10 bo luat hang hai", catalog);
    expect(unaccented?.articleNumber).toBe(10);
    expect(unaccented?.matchedDocumentIds).toEqual(["bo-luat-hang-hai-2015"]);

    const missingLaw = parseExplicitArticleQuery("Điều 5 Luật Hôn nhân và gia đình quy định gì?", catalog);
    expect(missingLaw?.matchedDocumentIds).toBeUndefined();
    expect(missingLaw?.documentHint).toBe("luat hon nhan va gia dinh");
  });

  test("renderGroundedClaims auto-expands colon-only claims when multiple evidences exist", () => {
    const c1 = makeCitation({
      id: "cit-108",
      documentId: "bo-luat-hinh-su-2015",
      documentTitle: "Bộ luật Hình sự số 100/2015/QH13",
      articleNumber: 108,
      articleTitle: "Tội phản bội Tổ quốc",
      clauseNumber: "1",
    });
    const c2 = makeCitation({
      id: "cit-123",
      documentId: "bo-luat-hinh-su-2015",
      documentTitle: "Bộ luật Hình sự số 100/2015/QH13",
      articleNumber: 123,
      articleTitle: "Tội giết người",
      clauseNumber: "1",
    });

    const rendered = renderGroundedClaims(
      [
        {
          text: "Các tội danh có thể bị xử phạt tử hình bao gồm:",
          evidence: [
            { citationId: "cit-108", quote: "phạt tù từ 12 năm đến 20 năm, tù chung thân hoặc tử hình" },
            { citationId: "cit-123", quote: "phạt tù từ 12 năm đến 20 năm, tù chung thân hoặc tử hình" },
          ],
        },
      ],
      "Những tội danh có thể tử hình",
      [c1, c2]
    );

    expect(rendered).toContain("Điều 108");
    expect(rendered).toContain("Bộ luật Hình sự số 100/2015/QH13");
    expect(rendered).toContain("Khoản 1");

    const flatRepeated = renderGroundedClaims(
      [
        { text: "Tội phản bội Tổ quốc có thể bị xử phạt tử hình.", evidence: [{ citationId: "cit-108", quote: "..." }] },
        { text: "Tội giết người có thể bị xử phạt tử hình.", evidence: [{ citationId: "cit-123", quote: "..." }] },
        { text: "Tội khủng bố có thể bị xử phạt tử hình.", evidence: [{ citationId: "cit-123", quote: "..." }] },
      ],
      "Những tội danh có thể tử hình",
      [c1, c2]
    );
    expect(flatRepeated).toContain("Theo các căn cứ pháp lý được truy xuất");
    expect(flatRepeated).toContain("\n- **Tội phản bội Tổ quốc**");
    expect(flatRepeated).not.toContain("có thể bị xử phạt tử hình.\n\nTội giết người");
  });

  test("validateGroundedAnswer handles old/new Vietnamese tone placement and rejects hallucinated numbers", () => {
    const cit = makeCitation({
      contentSnippet: "Thỏa thuận lãi suất không được vượt quá 20%/năm; phần vượt quá không có hiệu lực đối với hợp đồng hòa giải.",
    });

    const valid = validateGroundedAnswer(
      JSON.stringify({
        claims: [
          {
            text: "Lãi suất không được vượt quá 20%/năm.",
            evidence: [{ citationId: cit.id, quote: "lãi suất không được vượt quá 20%/năm... hợp đồng hoà giải" }],
          },
        ],
      }),
      "Lãi suất tối đa là bao nhiêu?",
      [cit]
    );
    expect(valid).not.toBeNull();

    const invalidNum = validateGroundedAnswer(
      JSON.stringify({
        claims: [
          {
            text: "Mức phạt là 50 triệu đồng nếu vượt quá 20%/năm.",
            evidence: [{ citationId: cit.id, quote: "Thỏa thuận lãi suất không được vượt quá 20%/năm" }],
          },
        ],
      }),
      "Lãi suất tối đa là bao nhiêu?",
      [cit]
    );
    expect(invalidNum).toBeNull();
  });

  test("validateIRACResult allows list item numbers while rejecting fabricated penalties", () => {
    const cit = makeCitation({
      id: "cit-328",
      articleNumber: 328,
      articleTitle: "Đặt cọc",
      contentSnippet: "Nếu bên nhận cọc từ chối việc giao kết, thực hiện hợp đồng thì phải trả cho bên đặt cọc tài sản đặt cọc và một khoản tiền tương đương giá trị tài sản đặt cọc.",
    });

    const irac: ScenarioAnalysisResult = {
      factSummary: {
        parties: [{ name: "A", role: "Bên đặt cọc" }, { name: "B", role: "Bên nhận cọc" }],
        keyEvents: ["A đặt cọc 50 triệu, B từ chối bán."],
        coreDispute: "Hoàn trả và phạt cọc.",
      },
      legalBases: [
        {
          citationId: "cit-328",
          documentTitle: "Bộ luật Dân sự số 91/2015/QH13",
          articleNumber: 328,
          articleTitle: "Đặt cọc",
          keyPrinciple: "Trả lại cọc và một khoản tương đương.",
          quote: "phải trả cho bên đặt cọc tài sản đặt cọc và một khoản tiền tương đương giá trị tài sản đặt cọc",
        },
      ],
      detailedAnalysis: {
        issue: "B có phải trả cọc không?",
        ruleApplication: "Áp dụng Điều 328.",
        conclusion: "1. B phải trả lại 50 triệu tiền cọc và 50 triệu tiền phạt cọc.",
        penalties: "1. Trả lại tài sản đặt cọc và khoản tiền tương đương.",
        recommendations: ["Yêu cầu hoàn trả bằng văn bản."],
      },
    };

    expect(validateIRACResult(structuredClone(irac), [cit], "A đặt cọc 50 triệu").isValid).toBe(true);

    const badIrac = structuredClone(irac);
    badIrac.detailedAnalysis.penalties = "1. Phạt hành chính 200 triệu đồng.";
    expect(validateIRACResult(badIrac, [cit], "A đặt cọc 50 triệu").isValid).toBe(false);
  });
});

