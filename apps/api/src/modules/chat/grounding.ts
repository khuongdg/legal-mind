import { z } from "zod";
import type { Citation } from "@legal-mind/legal-schemas";
import {
  extractNumbers,
  normalizeVietnameseSourceText,
  normalizeVietnameseText,
  splitQuoteParts,
} from "../../lib/text-normalization";

const GroundedClaimSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  evidence: z.array(z.object({
    citationId: z.string().min(1),
    quote: z.string().trim().min(10).max(3000),
  }).strict()).min(1).max(30),
}).strict();

const GroundedAnswerSchema = z.object({
  claims: z.array(GroundedClaimSchema).max(50),
  abstention: z.string().trim().max(1000).optional(),
}).strict();

export type GroundedClaim = z.infer<typeof GroundedClaimSchema>;

export function validateGroundedAnswer(
  rawOutput: string,
  query: string,
  citations: Citation[],
  onReject?: (reason: string) => void,
  sourceIds?: ReadonlyMap<string, string>
): GroundedClaim[] | null {
  const reject = (reason: string) => {
    onReject?.(reason);
    return null;
  };

  let parsedJson: unknown;
  try {
    const unfenced = rawOutput
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    try {
      parsedJson = JSON.parse(unfenced);
    } catch {
      const objectStart = unfenced.indexOf("{");
      const objectEnd = unfenced.lastIndexOf("}");
      if (objectStart < 0 || objectEnd <= objectStart) return reject("invalid_json");
      parsedJson = JSON.parse(unfenced.slice(objectStart, objectEnd + 1));
    }
  } catch {
    return reject("invalid_json");
  }

  const parsed = GroundedAnswerSchema.safeParse(parsedJson);
  if (!parsed.success) return reject(`invalid_schema:${parsed.error.issues.map((issue) => `${issue.path.join(".")}:${issue.code}`).join(",")}`);
  if (parsed.data.claims.length === 0) return reject("no_claims");

  const citationsById = new Map(citations.map((citation) => [citation.id, citation]));
  const queryNumbers = extractNumbers(query);

  for (const claim of parsed.data.claims) {
    if (parsed.data.claims.length === 1 && /:\s*$/.test(claim.text.trim())) {
      return reject("incomplete_colon_only_claim");
    }
    if (/(?:với một số điều kiện|theo một số quy định|một số trường hợp cụ thể|các điểm liên quan)/i.test(claim.text)) {
      return reject("vague_placeholder_summary");
    }
    const evidenceText: string[] = [];
    for (const evidence of claim.evidence) {
      evidence.citationId = sourceIds?.get(evidence.citationId) ?? evidence.citationId;
      const citation = citationsById.get(evidence.citationId);
      if (!citation) return reject("citation_not_in_retrieval");

      let currentCitation: Citation = citation;
      const quoteParts = splitQuoteParts(evidence.quote);

      for (const quotePart of quoteParts) {
        const normPart = normalizeVietnameseSourceText(quotePart);
        if (!normalizeVietnameseSourceText(currentCitation.contentSnippet).includes(normPart)) {
          const matched: Citation | undefined = citations.find((c: Citation) =>
            normalizeVietnameseSourceText(c.contentSnippet).includes(normPart)
          );
          if (matched) {
            evidence.citationId = matched.id;
            currentCitation = matched;
          } else {
            return reject("quote_not_exact_source_substring");
          }
        }
        evidenceText.push(quotePart);
      }
    }

    const claimText = normalizeVietnameseText(claim.text);
    const combinedEvidence = normalizeVietnameseText(evidenceText.join(" "));
    const hasViolationInClaim = /(không được phép|không được vượt quá|vượt quá|không có hiệu lực|không hợp lệ|không hợp pháp|vi phạm|trái pháp luật|bất hợp pháp|bị cấm|bị vô hiệu)/i.test(claimText);
    const isPermissionConclusion = /(được phép|được chấp nhận|không vi phạm|không phạm luật|hợp pháp|hợp lệ|đúng quy định|không bị cấm)/i.test(claimText) && !hasViolationInClaim;
    const contradictsSourceLimit = /(không được phép|không được vượt quá|vượt quá|không có hiệu lực|không hợp lệ|không hợp pháp|vi phạm|trái pháp luật|bất hợp pháp|không được chấp nhận|bị cấm|bị vô hiệu)/i.test(combinedEvidence);
    if (isPermissionConclusion && contradictsSourceLimit) {
      return reject("unsupported_permission_conclusion");
    }

    const evidenceNumbers = extractNumbers(evidenceText.join(" "));
    for (const citation of citations) {
      evidenceNumbers.add(String(citation.articleNumber));
      if (citation.clauseNumber !== undefined) {
        evidenceNumbers.add(String(citation.clauseNumber));
      }
      for (const number of extractNumbers(`${citation.documentTitle} ${citation.documentCode} ${citation.articleTitle} ${citation.effectiveDate ?? ""} ${citation.issuedDate ?? ""}`)) {
        evidenceNumbers.add(number);
      }
    }
    for (const evidence of claim.evidence) {
      const citation = citationsById.get(evidence.citationId)!;
      for (const number of extractNumbers(citation.contentSnippet)) {
        evidenceNumbers.add(number);
      }
    }
    for (const number of extractNumbers(claim.text)) {
      const normalizedNum = !Number.isNaN(Number(number)) ? String(Number(number)) : number;
      if (
        !evidenceNumbers.has(number) &&
        !evidenceNumbers.has(normalizedNum) &&
        !queryNumbers.has(number) &&
        !queryNumbers.has(normalizedNum)
      ) {
        return reject(`unsupported_number:${number}`);
      }
    }
  }

  return parsed.data.claims;
}
