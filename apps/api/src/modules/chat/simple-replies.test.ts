import { describe, expect, it } from "bun:test";
import { getSimpleReply } from "./simple-replies";

describe("simple replies", () => {
  it("matches complete greetings, identity questions and thanks", () => {
    expect(getSimpleReply("  HI! ")).toContain("Chào bạn");
    expect(getSimpleReply("Bạn là ai?")).toContain("Tôi là Legal Mind");
    expect(getSimpleReply("cam on ban")).toContain("Rất vui");
  });
  it("does not swallow a question accompanying a greeting", () => {
    expect(getSimpleReply("Xin chào, cho tôi hỏi nghỉ việc cần báo trước bao lâu?")).toBeNull();
    expect(getSimpleReply("Bạn là ai và có thể tra cứu luật nào?")).toBeNull();
  });
});
