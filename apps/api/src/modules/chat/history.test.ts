import { describe, expect, it } from "bun:test";
import {
  buildPreviewSnippet,
  buildSessionTitle,
  inferLegalCategory,
  isValidUuid,
} from "./history";

describe("Chat History Helpers", () => {
  it("validates UUID strings accurately", () => {
    expect(isValidUuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidUuid("local-1700000000000")).toBe(false);
    expect(isValidUuid("")).toBe(false);
    expect(isValidUuid(null)).toBe(false);
  });

  it("builds concise session titles from user messages", () => {
    expect(buildSessionTitle("   ")).toBe("Cuộc hội thoại mới");
    expect(buildSessionTitle("Nghỉ việc\n  cần báo trước   bao nhiêu ngày?")).toBe(
      "Nghỉ việc cần báo trước bao nhiêu ngày?"
    );
    const longText = "a".repeat(100);
    const title = buildSessionTitle(longText);
    expect(title.length).toBe(80);
    expect(title.endsWith("...")).toBe(true);
  });

  it("strips markdown characters for preview snippets", () => {
    expect(buildPreviewSnippet("**Căn cứ** `Điều 36` > Bộ luật Lao động 2019")).toBe(
      "Căn cứ Điều 36 Bộ luật Lao động 2019"
    );
  });

  it("infers Vietnamese legal categories from query and scope", () => {
    expect(inferLegalCategory("Nghỉ việc cần báo trước bao nhiêu ngày?")).toBe("Lao động");
    expect(inferLegalCategory("Thành lập công ty TNHH 2 thành viên")).toBe("Doanh nghiệp");
    expect(inferLegalCategory("Cần lưu ý gì khi ký hợp đồng thuê nhà?")).toBe("Hợp đồng");
    expect(inferLegalCategory("Hàng thừa kế theo pháp luật khi không có di chúc")).toBe("Dân sự");
    expect(inferLegalCategory("Xin chào trợ lý")).toBe("Pháp luật chung");
  });
});

