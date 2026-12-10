import { describe, expect, test } from "bun:test";
import { parseExplicitArticleQuery, type DocumentCatalogEntry } from "./service";

const SAMPLE_CATALOG: DocumentCatalogEntry[] = [
  { id: "blds-2015", title: "Bộ luật Dân sự số 91/2015/QH13", codeNumber: "91/2015/QH13" },
  { id: "bo-luat-to-tung-dan-su-2015", title: "Bộ luật Tố tụng dân sự số 92/2015/QH13", codeNumber: "92/2015/QH13" },
  { id: "blld-2019", title: "Bộ luật Lao động số 45/2019/QH14", codeNumber: "45/2019/QH14" },
  { id: "bo-luat-hang-hai-2015", title: "Bộ luật Hàng hải Việt Nam số 95/2015/QH13", codeNumber: "95/2015/QH13" },
  { id: "luat-quan-ly-ngoai-thuong", title: "Luật Quản lý ngoại thương số 05/2017/QH14", codeNumber: "05/2017/QH14" },
  { id: "ldd-2013", title: "Luật Đất đai số 45/2013/QH13", codeNumber: "45/2013/QH13" },
  { id: "ldd-2024", title: "Luật Đất đai số 31/2024/QH15", codeNumber: "31/2024/QH15" },
];

describe("parseExplicitArticleQuery", () => {
  test("returns null when no explicit article is mentioned", () => {
    expect(parseExplicitArticleQuery("Hợp đồng vô hiệu khi nào?", SAMPLE_CATALOG)).toBeNull();
  });

  test("matches newly added laws dynamically without hardcoding", () => {
    const result = parseExplicitArticleQuery("Điều 10 Bộ luật Hàng hải Việt Nam quy định gì?", SAMPLE_CATALOG);
    expect(result).toEqual({
      articleNumber: 10,
      clauseNumber: undefined,
      matchedDocumentIds: ["bo-luat-hang-hai-2015"],
    });

    const foreignTrade = parseExplicitArticleQuery("Khoản 2a Điều 15 Luật Quản lý ngoại thương", SAMPLE_CATALOG);
    expect(foreignTrade).toEqual({
      articleNumber: 15,
      clauseNumber: "2a",
      matchedDocumentIds: ["luat-quan-ly-ngoai-thuong"],
    });
  });

  test("prefers more specific law title over shorter overlapping title", () => {
    const result = parseExplicitArticleQuery("Điều 5 Bộ luật Tố tụng dân sự", SAMPLE_CATALOG);
    expect(result?.matchedDocumentIds).toEqual(["bo-luat-to-tung-dan-su-2015"]);
  });

  test("matches by automatic acronym and document code number", () => {
    const byAcronym = parseExplicitArticleQuery("Khoản 1 Điều 468 BLDS", SAMPLE_CATALOG);
    expect(byAcronym?.matchedDocumentIds).toEqual(["blds-2015"]);
    expect(byAcronym?.clauseNumber).toBe("1");

    const byCode = parseExplicitArticleQuery("Điều 35 văn bản 45/2019/QH14", SAMPLE_CATALOG);
    expect(byCode?.matchedDocumentIds).toEqual(["blld-2019"]);
  });

  test("disambiguates documents sharing the same title by year", () => {
    const result = parseExplicitArticleQuery("Điều 12 Luật Đất đai 2024", SAMPLE_CATALOG);
    expect(result?.matchedDocumentIds).toEqual(["ldd-2024"]);
  });

  test("extracts fallback documentHint when asked law is not in catalog", () => {
    const result = parseExplicitArticleQuery("Điều 5 Luật Hôn nhân và gia đình quy định gì?", SAMPLE_CATALOG);
    expect(result).toEqual({
      articleNumber: 5,
      clauseNumber: undefined,
      documentHint: "luat hon nhan va gia dinh",
    });
  });
});

