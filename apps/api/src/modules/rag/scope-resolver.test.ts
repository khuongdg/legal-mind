import { describe, expect, test } from "bun:test";
import { matchCollectionIdsForScope, type LegalCollectionEntry } from "./scope-resolver";

const SAMPLE_COLLECTIONS: LegalCollectionEntry[] = [
  { id: "vn-law", name: "Pháp luật Việt Nam", documentCount: 8 },
  { id: "civil-contract-law", name: "Dân sự và hợp đồng", documentCount: 2 },
  { id: "labor-law", name: "Pháp luật lao động", documentCount: 1 },
  { id: "commercial-law", name: "Pháp luật thương mại", documentCount: 1 },
  { id: "land-law", name: "Pháp luật đất đai", documentCount: 1 },
  { id: "business-law", name: "Pháp luật doanh nghiệp", documentCount: 1 },
  { id: "criminal-law", name: "Hình sự và tố tụng hình sự", documentCount: 2 },
];

describe("matchCollectionIdsForScope", () => {
  test("returns undefined for full-corpus scope or empty scope", () => {
    expect(matchCollectionIdsForScope(undefined, SAMPLE_COLLECTIONS)).toBeUndefined();
    expect(matchCollectionIdsForScope("Pháp luật Việt Nam", SAMPLE_COLLECTIONS)).toBeUndefined();
    expect(matchCollectionIdsForScope("vn-law", SAMPLE_COLLECTIONS)).toBeUndefined();
  });

  test("maps all UI scope labels dynamically to matching DB collection IDs", () => {
    expect(matchCollectionIdsForScope("Luật Lao động & Việc làm", SAMPLE_COLLECTIONS)).toEqual(["labor-law"]);
    expect(matchCollectionIdsForScope("Luật Doanh nghiệp & Đầu tư", SAMPLE_COLLECTIONS)).toEqual(["business-law"]);
    expect(matchCollectionIdsForScope("Luật Dân sự & Hợp đồng", SAMPLE_COLLECTIONS)).toEqual(["civil-contract-law"]);
    expect(matchCollectionIdsForScope("Luật Thương mại & Thuế", SAMPLE_COLLECTIONS)).toEqual(["commercial-law"]);
    expect(matchCollectionIdsForScope("Luật Đất đai", SAMPLE_COLLECTIONS)).toEqual(["land-law"]);
    expect(matchCollectionIdsForScope("Hình sự & Tố tụng hình sự", SAMPLE_COLLECTIONS)).toEqual(["criminal-law"]);
  });

  test("ignores collections that have zero linked documents", () => {
    const emptyCollections: LegalCollectionEntry[] = [
      { id: "labor-law", name: "Pháp luật lao động", documentCount: 0 },
    ];
    expect(matchCollectionIdsForScope("Luật Lao động & Việc làm", emptyCollections)).toBeUndefined();
  });
});

