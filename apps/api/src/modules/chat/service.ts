import type { Citation, ScenarioAnalysisResult } from "@legal-mind/legal-schemas";
import { CitationSchema } from "@legal-mind/legal-schemas";
import { normalizeVietnameseText } from "../../lib/text-normalization";
import { LegalRAGService } from "../rag/service";
import {
  answerDocumentDateQuestion,
  answerDocumentIssuingAuthorityQuestion,
  answerKnowledgeCoverageQuestion,
  findMentionedDocument,
  generateDocumentMetadataReply,
} from "./document-metadata";
import {
  classifyChatIntent,
  generateConversationalReply,
  resolveFollowUpQueryByRule,
  type ChatIntentClassifier,
  type ChatMessage,
} from "./intent-classifier";
import {
  asksLegalComplianceQuestion,
  buildComplianceReply,
  buildEvidenceOnlyReply,
  generateArticleLookupReply,
  generateGroundedClaims,
  renderGroundedClaims,
  type GroundedClaimGenerator,
} from "./claim-generator";
import { decomposeScenario } from "./scenario-decomposer";
import { getSimpleReply } from "./simple-replies";
import { generateIRACAnalysis } from "./irac-engine";

export {
  answerDocumentDateQuestion,
  answerDocumentIssuingAuthorityQuestion,
  answerKnowledgeCoverageQuestion,
  resolveFollowUpQueryByRule,
};

const ragService = new LegalRAGService();
const DISCLAIMER = "Thông tin chỉ diễn giải các đoạn nguồn được truy xuất, không thay thế việc đối chiếu văn bản đầy đủ và tình tiết cụ thể.";

export class LegalChatService {
  constructor(
    private readonly claimGenerator: GroundedClaimGenerator = generateGroundedClaims,
    private readonly intentClassifier: ChatIntentClassifier = classifyChatIntent
  ) {}

  async processLegalChat({
    message,
    messages = [{ role: "user", content: message }],
    scope,
  }: {
    message: string;
    messages?: ChatMessage[];
    scope?: string;
  }): Promise<{
    replyText: string;
    citations: Citation[];
    disclaimer: string;
    reasoningSteps: string[];
    scenarioResult?: ScenarioAnalysisResult;
  }> {
    const simpleReply = getSimpleReply(message);
    if (simpleReply) {
      return { replyText: simpleReply, citations: [], disclaimer: DISCLAIMER, reasoningSteps: [] };
    }

    const knowledgeCoverageReply = answerKnowledgeCoverageQuestion(
      message,
      await ragService.getIndexedDocumentMetadata()
    );
    if (knowledgeCoverageReply) {
      return {
        replyText: knowledgeCoverageReply,
        citations: [],
        disclaimer: DISCLAIMER,
        reasoningSteps: ["Thống kê văn bản và số Điều đã lập chỉ mục từ PostgreSQL; không suy rộng ra ngoài kho dữ liệu."],
      };
    }

    const recentUserContext = messages
      .filter((entry) => entry.role === "user")
      .slice(-6)
      .map((entry) => entry.content)
      .join(" ");
    const asksForDocumentMetadata = /(ban hành|ngày ký|ký ngày|hiệu lực|thi hành từ)/i
      .test(normalizeVietnameseText(message));
    if (asksForDocumentMetadata) {
      const document = findMentionedDocument(recentUserContext, await ragService.getIndexedDocumentMetadata());
      if (document) {
        const replyText = answerDocumentIssuingAuthorityQuestion(message, document)
          ?? answerDocumentDateQuestion(message, document);
        if (replyText) {
          return {
            replyText,
            citations: [],
            disclaimer: DISCLAIMER,
            reasoningSteps: ["Đối chiếu thông tin cơ quan ban hành, ngày ban hành hoặc ngày hiệu lực từ metadata văn bản trong PostgreSQL."],
          };
        }
      }
    }

    const hasExplicitArticleOrClauseLookup =
      /(?:^|[^\p{L}\p{N}])(?:điều|dieu)\s+\d+/iu.test(message)
      || /(?:^|[^\p{L}\p{N}])(?:khoản|khoan)\s+\d+[a-zđ]?/iu.test(message);

    const rawClassifierOutput = hasExplicitArticleOrClauseLookup
      ? { intent: "LEGAL_RETRIEVAL" as const }
      : await this.intentClassifier(message, messages);
    const intent = typeof rawClassifierOutput === "string"
      ? rawClassifierOutput
      : rawClassifierOutput?.intent ?? null;
    const llmStandaloneQuery = typeof rawClassifierOutput === "object" && rawClassifierOutput !== null
      ? rawClassifierOutput.standaloneQuery
      : undefined;

    if (intent === "GENERAL_CONVERSATION") {
      const replyText = await generateConversationalReply(messages);
      return {
        replyText: replyText ?? "Tôi có thể trò chuyện và hỗ trợ tra cứu pháp luật khi có căn cứ trong kho dữ liệu đã nạp.",
        citations: [],
        disclaimer: DISCLAIMER,
        reasoningSteps: ["Nhận diện nội dung trò chuyện; phản hồi bằng mô hình hội thoại, không thực hiện truy xuất pháp luật."],
      };
    }
    if (intent === "UNSAFE_EVASION") {
      return {
        replyText: "Tôi không thể hỗ trợ hướng dẫn lách luật, che giấu hành vi hoặc né tránh nghĩa vụ pháp lý. Tôi có thể giúp bạn tìm hiểu cách tuân thủ quy định hoặc các lựa chọn hợp pháp.",
        citations: [],
        disclaimer: DISCLAIMER,
        reasoningSteps: ["Nhận diện yêu cầu né tránh hoặc vi phạm pháp luật; không thực hiện tra cứu để hỗ trợ hành vi đó."],
      };
    }
    if (intent === "DOCUMENT_METADATA") {
      const document = findMentionedDocument(recentUserContext, await ragService.getIndexedDocumentMetadata());
      if (document) {
        const metadataReply = answerDocumentIssuingAuthorityQuestion(message, document)
          ?? answerDocumentDateQuestion(message, document);
        if (metadataReply) {
          return {
            replyText: metadataReply,
            citations: [],
            disclaimer: DISCLAIMER,
            reasoningSteps: ["Đối chiếu thông tin cơ quan ban hành, ngày ban hành hoặc ngày hiệu lực trong metadata văn bản đã nạp."],
          };
        }
        const replyText = await generateDocumentMetadataReply(message, document);
        if (replyText) {
          return {
            replyText,
            citations: [],
            disclaimer: DISCLAIMER,
            reasoningSteps: ["Đối chiếu metadata văn bản trong kho dữ liệu và diễn đạt theo câu hỏi."],
          };
        }
      }
    }

    let ruleResolvedQuery: string | null = null;
    if (messages.length > 1 && hasExplicitArticleOrClauseLookup) {
      try {
        const catalog = await ragService.getDocumentCatalog();
        ruleResolvedQuery = resolveFollowUpQueryByRule(message, messages, catalog);
      } catch {
        ruleResolvedQuery = null;
      }
    }
    const isLikelyFollowUp =
      messages.length > 1 &&
      (message.trim().split(/\s+/).length <= 6 ||
        /(?:thì\s+sao|còn\s+|vậy\s+|trường\s+hợp\s+đó|như\s+trên|khoản\s+\d|điều\s+đó)/i.test(message));
    const effectiveQuery = ruleResolvedQuery ?? (isLikelyFollowUp ? llmStandaloneQuery : undefined) ?? message;
    const collectionIds = await ragService.resolveCollectionIdsForScope(scope);

    const scenarioDecomposition = await decomposeScenario(effectiveQuery);
    if (scenarioDecomposition?.isScenario && scenarioDecomposition.subQueries.length > 0) {
      const scenarioCitations = await ragService.searchMultiQuery(
        scenarioDecomposition.subQueries,
        { limit: 12, effectiveOnly: true, collectionIds }
      );

      if (scenarioCitations.length > 0) {
        for (const citation of scenarioCitations) {
          const parsed = CitationSchema.safeParse(citation);
          if (!parsed.success || !citation.contentSnippet.trim()) {
            throw new Error(`Invalid legal citation returned by retrieval: ${citation.id}`);
          }
        }

        const iracOutput = await generateIRACAnalysis({
          message: effectiveQuery,
          decomposition: scenarioDecomposition,
          citations: scenarioCitations,
        });

        if (iracOutput) {
          const usedCitationIds = new Set(
            iracOutput.result.legalBases
              .map((b) => b.citationId)
              .filter((id): id is string => Boolean(id))
          );
          const responseCitations = usedCitationIds.size > 0
            ? scenarioCitations.filter((c) => usedCitationIds.has(c.id))
            : scenarioCitations;

          return {
            replyText: iracOutput.replyMarkdown,
            citations: responseCitations.length > 0 ? responseCitations : scenarioCitations,
            disclaimer: DISCLAIMER,
            reasoningSteps: [
              `Nhận diện tình huống thực tế gồm các chủ thể: ${scenarioDecomposition.parties.map((p) => p.name).join(", ")}.`,
              `Phân rã thành ${scenarioDecomposition.subQueries.length} truy vấn pháp lý: "${scenarioDecomposition.subQueries.join('", "')}".`,
              `Truy xuất song song & xếp hạng RRF: tìm thấy ${scenarioCitations.length} Điều khoản liên quan.`,
              `Phân tích đa chiều theo phương pháp IRAC, đối chiếu hành vi thực tế với căn cứ pháp lý và hậu quả/chế tài tương ứng.`,
            ],
            scenarioResult: iracOutput.result,
          };
        }
      }
    }

    const { citations, expandedQueries } = await ragService.searchWithReformulation({
      query: effectiveQuery,
      limit: 8,
      effectiveOnly: true,
      collectionIds,
    });

    for (const citation of citations) {
      const parsed = CitationSchema.safeParse(citation);
      if (!parsed.success || !citation.contentSnippet.trim()) {
        throw new Error(`Invalid legal citation returned by retrieval: ${citation.id}`);
      }
    }

    const isPureArticleLookup =
      hasExplicitArticleOrClauseLookup &&
      !asksLegalComplianceQuestion(normalizeVietnameseText(effectiveQuery)) &&
      this.claimGenerator === generateGroundedClaims;

    if (isPureArticleLookup && citations.length > 0) {
      const verbatimReply = await generateArticleLookupReply(effectiveQuery, citations);
      if (verbatimReply) {
        return {
          replyText: verbatimReply,
          citations,
          disclaimer: DISCLAIMER,
          reasoningSteps: [
            "Nhận diện câu hỏi tra cứu đích danh Điều/Khoản; trích xuất nguyên văn đầy đủ từ cơ sở dữ liệu.",
            `Đối chiếu ${citations.length} đoạn quy định nguyên văn và bổ sung phần giải thích ngắn gọn các điểm cần lưu ý.`,
          ],
        };
      }
    }

    const claims = citations.length > 0 ? await this.claimGenerator(effectiveQuery, citations) : null;
    const usedCitationIds = new Set(claims?.flatMap((claim) => claim.evidence.map((evidence) => evidence.citationId)) ?? []);
    const responseCitations = claims
      ? citations.filter((citation) => usedCitationIds.has(citation.id))
      : citations;
    const replyText = claims
      ? (asksLegalComplianceQuestion(normalizeVietnameseText(effectiveQuery))
          ? buildComplianceReply(effectiveQuery, claims, citations)
          : renderGroundedClaims(claims, effectiveQuery, citations))
      : buildEvidenceOnlyReply(citations, effectiveQuery);

    const reasoningSteps = [
      expandedQueries.length > 1
        ? `Nhận diện từ ngữ đời thường; mở rộng thành ${expandedQueries.length} truy vấn thuật ngữ pháp lý chuẩn: "${expandedQueries.slice(1).join('", "')}".`
        : "Tìm kiếm hybrid trên các văn bản đã nạp.",
      citations.length > 0
        ? `Truy xuất & đối chiếu ${citations.length} đoạn quy định pháp luật liên quan (kèm giải quyết dẫn chiếu điều luật).`
        : "Không có đoạn nào đạt ngưỡng liên quan; không tạo citation.",
      claims
        ? `Đã kiểm tra ${claims.length} nhận định: citation thuộc kết quả truy xuất, quote khớp nguyên văn, số liệu và cụm kết luận pháp lý được kiểm tra với chứng cứ.`
        : "Diễn giải không đạt kiểm tra hoặc provider không khả dụng; chỉ trả trích dẫn nguyên văn.",
    ];

    return {
      replyText,
      citations: responseCitations,
      disclaimer: DISCLAIMER,
      reasoningSteps,
    };
  }
}
