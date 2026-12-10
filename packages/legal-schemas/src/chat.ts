import { z } from "zod";
import { CitationSchema } from "./citation";

export const LegalChatRequestSchema = z.object({
  id: z.string().optional(),
  messages: z.array(z.object({
    id: z.string().optional(),
    role: z.enum(["user", "assistant", "system"]),
    content: z.string(),
  })),
  caseContext: z.object({
    disputeType: z.string().optional(),
    userRole: z.string().optional(), // 'plaintiff' (người khởi kiện), 'defendant' (bị đơn), 'employee' (người lao động)...
  }).optional(),
});

export type LegalChatRequest = z.infer<typeof LegalChatRequestSchema>;

export const ScenarioPartySchema = z.object({
  name: z.string(),
  role: z.string(),
  description: z.string().optional(),
});
export type ScenarioParty = z.infer<typeof ScenarioPartySchema>;

export const ScenarioDecompositionSchema = z.object({
  isScenario: z.boolean(),
  parties: z.array(ScenarioPartySchema).default([]),
  keyEvents: z.array(z.string()).default([]),
  coreDispute: z.string().default(""),
  subQueries: z.array(z.string().min(5)).max(5).default([]),
});
export type ScenarioDecomposition = z.infer<typeof ScenarioDecompositionSchema>;

export const ScenarioFactSummarySchema = z.object({
  parties: z.array(ScenarioPartySchema),
  keyEvents: z.array(z.string()),
  coreDispute: z.string(),
});
export type ScenarioFactSummary = z.infer<typeof ScenarioFactSummarySchema>;

export const ScenarioLegalRuleSchema = z.object({
  citationId: z.string().optional(),
  documentTitle: z.string(),
  articleNumber: z.number(),
  articleTitle: z.string(),
  clauseNumber: z.union([z.number(), z.string()]).optional(),
  keyPrinciple: z.string(),
  quote: z.string().optional(),
});
export type ScenarioLegalRule = z.infer<typeof ScenarioLegalRuleSchema>;

export const ScenarioDetailedAnalysisSchema = z.object({
  issue: z.string(), // Vấn đề pháp lý
  ruleApplication: z.string(), // Phân tích áp dụng điều luật vào tình tiết thực tế
  conclusion: z.string(), // Kết luận
  penalties: z.string().optional(), // Hình phạt / chế tài / hậu quả pháp lý phải chịu (nếu có)
  recommendations: z.array(z.string()), // Lời khuyên & hướng xử lý
});
export type ScenarioDetailedAnalysis = z.infer<typeof ScenarioDetailedAnalysisSchema>;

export const ScenarioAnalysisResultSchema = z.object({
  factSummary: ScenarioFactSummarySchema,
  legalBases: z.array(ScenarioLegalRuleSchema),
  detailedAnalysis: ScenarioDetailedAnalysisSchema,
});
export type ScenarioAnalysisResult = z.infer<typeof ScenarioAnalysisResultSchema>;

export const LegalAssistantMetadataSchema = z.object({
  citations: z.array(CitationSchema).optional(),
  reasoningSteps: z.array(z.string()).optional(),
  disclaimer: z.string().default(
    "Thông tin trả lời từ Legal-Mind chỉ mang tính chất tham khảo cứu pháp lý và không cấu thành dịch vụ tư vấn pháp lý chính thức của Luật sư."
  ),
  isEmergencyAlert: z.boolean().default(false), // Cảnh báo thời hiệu sắp hết hoặc nguy cơ vi phạm hình sự
  scenarioResult: ScenarioAnalysisResultSchema.optional(),
});

export type LegalAssistantMetadata = z.infer<typeof LegalAssistantMetadataSchema>;

export const LegalChatResponseSchema = z.object({
  replyText: z.string(),
  citations: z.array(CitationSchema),
  disclaimer: z.string(),
  reasoningSteps: z.array(z.string()),
  scenarioResult: ScenarioAnalysisResultSchema.optional(),
  sessionId: z.string().optional(),
  sessionTitle: z.string().optional(),
  category: z.string().optional(),
});

export type LegalChatResponse = z.infer<typeof LegalChatResponseSchema>;

export const ChatMessageRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  citations: z.array(CitationSchema).default([]),
  reasoningSteps: z.array(z.string()).default([]),
  scenarioResult: ScenarioAnalysisResultSchema.optional(),
  createdAt: z.string(),
});

export type ChatMessageRecord = z.infer<typeof ChatMessageRecordSchema>;

export const ChatSessionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  scope: z.string(),
  isPinned: z.boolean(),
  lastMessagePreview: z.string(),
  citationsCount: z.number(),
  messageCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ChatSessionSummary = z.infer<typeof ChatSessionSummarySchema>;

export const ChatSessionDetailSchema = ChatSessionSummarySchema.extend({
  messages: z.array(ChatMessageRecordSchema),
});

export type ChatSessionDetail = z.infer<typeof ChatSessionDetailSchema>;
