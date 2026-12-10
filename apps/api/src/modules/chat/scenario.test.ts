import { describe, expect, it } from "bun:test";
import { ScenarioDecompositionSchema, ScenarioAnalysisResultSchema } from "@legal-mind/legal-schemas";
import { validateIRACResult, buildMarkdownFromIRAC } from "./irac-engine";
import type { Citation, ScenarioAnalysisResult } from "@legal-mind/legal-schemas";

describe("Scenario IRAC and Decomposition", () => {
  it("should validate and parse ScenarioDecompositionSchema", () => {
    const mockDecomposition = {
      isScenario: true,
      parties: [
        { name: "A", role: "Họa sỹ / Bên bán" },
        { name: "B", role: "Khách xem tranh / Bên mua" },
        { name: "C", role: "Người vận chuyển" },
      ],
      keyEvents: [
        "A và B ký hợp đồng mua bức tranh 'Êm' giá 2 triệu, A cam kết giao tận nhà B.",
        "B đã trả đủ 2 triệu cho A.",
        "A giao C chở tranh đến nhà B nhưng gặp mưa, C không dừng trú mưa.",
        "Tranh bị nhòe mực khi mở ra kiểm tra.",
      ],
      coreDispute: "B yêu cầu A bồi thường thiệt hại do tranh bị hỏng trong quá trình vận chuyển.",
      subQueries: [
        "thời điểm chịu rủi ro hợp đồng mua bán tài sản",
        "thực hiện nghĩa vụ thông qua người thứ ba",
        "sự kiện bất khả kháng trong giao hàng",
        "trách nhiệm do giao tài sản không đúng chất lượng",
      ],
    };

    const parsed = ScenarioDecompositionSchema.safeParse(mockDecomposition);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.parties.length).toBe(3);
      expect(parsed.data.subQueries.length).toBe(4);
    }
  });

  it("should validate IRAC results against retrieved citations and build formatted markdown", () => {
    const mockCitations: Citation[] = [
      {
        id: "cit-441",
        documentId: "blds-2015",
        documentTitle: "Bộ luật Dân sự 2015",
        documentCode: "91/2015/QH13",
        documentType: "BO_LUAT",
        articleNumber: 441,
        articleTitle: "Thời điểm chịu rủi ro",
        contentSnippet: "Bên bán chịu rủi ro đối với tài sản trước khi tài sản được giao cho bên mua, bên mua chịu rủi ro đối với tài sản kể từ thời điểm nhận tài sản, trừ trường hợp có thỏa thuận khác hoặc luật có quy định khác.",
        status: "ACTIVE",
        issuedDate: "2015-11-24",
        effectiveDate: "2017-01-01",
        officialUrl: "https://vanban.chinhphu.vn",
        relevanceScore: 0.95,
      },
    ];

    const mockIRAC: ScenarioAnalysisResult = {
      factSummary: {
        parties: [
          { name: "A", role: "Bên bán tranh" },
          { name: "B", role: "Bên mua tranh" },
          { name: "C", role: "Bên vận chuyển" },
        ],
        keyEvents: [
          "B mua tranh 'Êm' giá 2 triệu, A cam kết giao tận nhà B.",
          "C vận chuyển gặp mưa không trú làm nhòe tranh.",
        ],
        coreDispute: "B yêu cầu A bồi thường thiệt hại.",
      },
      legalBases: [
        {
          citationId: "cit-441",
          documentTitle: "Bộ luật Dân sự 2015",
          articleNumber: 441,
          articleTitle: "Thời điểm chịu rủi ro",
          keyPrinciple: "Bên bán chịu rủi ro cho đến khi tài sản được giao hoàn tất cho bên mua tại địa điểm thỏa thuận.",
          quote: "Bên bán chịu rủi ro đối với tài sản trước khi tài sản được giao cho bên mua",
        },
      ],
      detailedAnalysis: {
        issue: "A có phải bồi thường thiệt hại cho B do bức tranh bị nhòe mực trong lúc C vận chuyển hay không?",
        ruleApplication: "Vì A và B thỏa thuận giao tranh tận nhà B, nên thời điểm chuyển giao rủi ro là khi B nhận tranh tại nhà mình. Tranh bị nhòe mực trước khi giao hoàn tất nên rủi ro vẫn thuộc về A.",
        conclusion: "Yêu cầu bồi thường thiệt hại của B đối với A là hoàn toàn có căn cứ pháp lý.",
        recommendations: [
          "B có quyền yêu cầu A bồi thường giá trị bức tranh hoặc đổi bức tranh khác.",
          "A có nghĩa vụ bồi thường cho B, sau đó A có quyền yêu cầu C bồi hoàn.",
        ],
      },
    };

    const validatedSchema = ScenarioAnalysisResultSchema.safeParse(mockIRAC);
    expect(validatedSchema.success).toBe(true);

    const check = validateIRACResult(mockIRAC, mockCitations);
    expect(check.isValid).toBe(true);

    const markdown = buildMarkdownFromIRAC(mockIRAC);
    expect(markdown).toContain("Thời điểm chịu rủi ro");
    expect(markdown).toContain("Yêu cầu bồi thường thiệt hại của B đối với A là hoàn toàn có căn cứ pháp lý.");
    expect(markdown).not.toContain("4. Hình phạt / Chế tài phải chịu");
  });

  it("should validate and include penalties in markdown when present", () => {
    const mockIRACWithPenalty: ScenarioAnalysisResult = {
      factSummary: {
        parties: [{ name: "X", role: "Người bắn súng" }, { name: "P", role: "Nạn nhân" }],
        keyEvents: ["X bắn nhầm P khi đi săn."],
        coreDispute: "Trách nhiệm hình sự của X.",
      },
      legalBases: [
        {
          citationId: "cit-128",
          documentTitle: "Bộ luật Hình sự 2015",
          articleNumber: 128,
          articleTitle: "Tội vô ý làm chết người",
          keyPrinciple: "Người nào vô ý làm chết người, thì bị phạt cải tạo không giam giữ đến 03 năm hoặc phạt tù từ 01 năm đến 05 năm.",
        },
      ],
      detailedAnalysis: {
        issue: "X có phải chịu trách nhiệm hình sự không?",
        ruleApplication: "X có lỗi vô ý do cẩu thả khi không kiểm tra kỹ mục tiêu trước khi bắn.",
        conclusion: "X có thể bị truy cứu trách nhiệm hình sự theo Khoản 1 Điều 128 BLHS 2015.",
        penalties: "Phạt cải tạo không giam giữ đến 03 năm hoặc phạt tù từ 01 năm đến 05 năm.",
        recommendations: ["Hợp tác với cơ quan điều tra."],
      },
    };

    const parsed = ScenarioAnalysisResultSchema.safeParse(mockIRACWithPenalty);
    expect(parsed.success).toBe(true);

    const markdown = buildMarkdownFromIRAC(mockIRACWithPenalty);
    expect(markdown).toContain("4. Hình phạt / Chế tài phải chịu (nếu có):");
    expect(markdown).toContain("Phạt cải tạo không giam giữ đến 03 năm hoặc phạt tù từ 01 năm đến 05 năm.");
  });

  it("should re-link citation by quote, drop ungrounded bases, and reject fabricated quotes or penalty numbers", () => {
    const citations: Citation[] = [
      {
        id: "cit-blds-128",
        documentId: "blds-2015",
        documentTitle: "Bộ luật Dân sự 2015",
        documentCode: "91/2015/QH13",
        documentType: "BO_LUAT",
        articleNumber: 128,
        articleTitle: "Giao dịch dân sự vô hiệu do người xác lập không nhận thức và làm chủ được hành vi",
        contentSnippet: "Người có năng lực hành vi dân sự nhưng đã xác lập giao dịch vào đúng thời điểm không nhận thức và làm chủ được hành vi của mình thì có quyền yêu cầu Tòa án tuyên bố giao dịch dân sự đó là vô hiệu.",
        status: "ACTIVE",
        issuedDate: "2015-11-24",
        effectiveDate: "2017-01-01",
        officialUrl: "https://vanban.chinhphu.vn",
        relevanceScore: 0.9,
      },
      {
        id: "cit-blhs-128",
        documentId: "blhs-2015",
        documentTitle: "Bộ luật Hình sự 2015",
        documentCode: "100/2015/QH13",
        documentType: "BO_LUAT",
        articleNumber: 128,
        articleTitle: "Tội vô ý làm chết người",
        contentSnippet: "Người nào vô ý làm chết người, thì bị phạt cải tạo không giam giữ đến 03 năm hoặc phạt tù từ 01 năm đến 05 năm.",
        status: "ACTIVE",
        issuedDate: "2015-11-27",
        effectiveDate: "2018-01-01",
        officialUrl: "https://vanban.chinhphu.vn",
        relevanceScore: 0.95,
      },
    ];

    const baseResult: ScenarioAnalysisResult = {
      factSummary: {
        parties: [{ name: "X", role: "Người gây tai nạn" }],
        keyEvents: ["X vô ý làm chết người."],
        coreDispute: "Trách nhiệm hình sự của X.",
      },
      legalBases: [
        {
          citationId: "wrong-uuid-128",
          documentTitle: "Bộ luật Hình sự",
          articleNumber: 128,
          articleTitle: "Tội vô ý làm chết người",
          keyPrinciple: "Chế tài đối với hành vi vô ý làm chết người.",
          quote: "bị phạt cải tạo không giam giữ đến 03 năm hoặc phạt tù từ 01 năm đến 05 năm",
        },
        {
          citationId: "non-existent-999",
          documentTitle: "Luật Không Tồn Tại",
          articleNumber: 999,
          articleTitle: "Điều không có thật",
          keyPrinciple: "Không có thật.",
        },
      ],
      detailedAnalysis: {
        issue: "X có chịu trách nhiệm hình sự không?",
        ruleApplication: "Hành vi thỏa mãn cấu thành tội vô ý làm chết người.",
        conclusion: "X phạm tội theo Điều 128 Bộ luật Hình sự 2015.",
        penalties: "1. Phạt cải tạo không giam giữ đến 03 năm hoặc phạt tù từ 01 năm đến 05 năm.",
        recommendations: ["Hợp tác với cơ quan điều tra."],
      },
    };

    const validCheck = validateIRACResult(structuredClone(baseResult), citations);
    expect(validCheck.isValid).toBe(true);

    const clonedForCheck = structuredClone(baseResult);
    validateIRACResult(clonedForCheck, citations);
    expect(clonedForCheck.legalBases.length).toBe(1);
    expect(clonedForCheck.legalBases[0].citationId).toBe("cit-blhs-128");
    expect(clonedForCheck.legalBases[0].documentTitle).toBe("Bộ luật Hình sự 2015");

    const badQuoteResult = structuredClone(baseResult);
    badQuoteResult.legalBases[0].quote = "Nội dung bịa đặt hoàn toàn không có trong điều luật này";
    const badQuoteCheck = validateIRACResult(badQuoteResult, citations);
    expect(badQuoteCheck.isValid).toBe(false);

    const badPenaltyResult = structuredClone(baseResult);
    badPenaltyResult.detailedAnalysis.penalties = "Phạt tù từ 10 năm đến 20 năm.";
    const badPenaltyCheck = validateIRACResult(badPenaltyResult, citations);
    expect(badPenaltyCheck.isValid).toBe(false);
  });
});

