import React, { useState } from "react";
import {
  Users,
  BookOpen,
  Scale,
  CheckCircle2,
  AlertCircle,
  Clock,
  ArrowRight,
  ShieldCheck,
  ChevronRight,
  Sparkles,
  Gavel,
} from "lucide-react";
import type { Citation, ScenarioAnalysisResult } from "@legal-mind/legal-schemas";

interface ScenarioAnalysisCardProps {
  result: ScenarioAnalysisResult;
  citations?: Citation[];
  onSelectCitation?: (citation: Citation) => void;
}

const renderInlineFormatting = (text: string) =>
  text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return (
        <em key={idx} className="italic text-slate-700 dark:text-slate-300">
          {part.slice(1, -1)}
        </em>
      );
    }
    return part;
  });

const FormattedAnalysisText: React.FC<{ content: string; className?: string }> = ({
  content,
  className = "text-slate-700 dark:text-slate-300",
}) => {
  if (!content) return null;
  const lines = content.split(/\r?\n/);

  return (
    <div className={`space-y-1.5 leading-relaxed ${className}`}>
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;

        // Sub-bullet (indented in source with 2+ spaces before -, *, •)
        const isIndentedBullet = /^\s{2,}[-*•]\s+/.test(rawLine);
        if (/^\s*[-*•]\s+/.test(rawLine)) {
          const itemText = trimmed.replace(/^[-*•]\s+/, "");
          return (
            <div
              key={idx}
              className={`flex items-start gap-2 ${isIndentedBullet ? "pl-5" : "pl-1.5"}`}
            >
              <span
                className={`mt-1.5 h-1.5 w-1.5 rounded-full shrink-0 ${
                  isIndentedBullet
                    ? "border border-slate-400 dark:border-slate-500"
                    : "bg-slate-400 dark:bg-slate-500"
                }`}
              />
              <div className="flex-1">{renderInlineFormatting(itemText)}</div>
            </div>
          );
        }

        // Numbered section heading / item (e.g. "1. Trường hợp...")
        const numberedMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
        if (numberedMatch) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pt-1 first:pt-0 font-semibold text-slate-900 dark:text-white">
              <span className="shrink-0">{numberedMatch[1]}</span>
              <div className="flex-1">{renderInlineFormatting(numberedMatch[2])}</div>
            </div>
          );
        }

        return <p key={idx}>{renderInlineFormatting(trimmed)}</p>;
      })}
    </div>
  );
};

export const ScenarioAnalysisCard: React.FC<ScenarioAnalysisCardProps> = ({
  result,
  citations = [],
  onSelectCitation,
}) => {
  const [activeTab, setActiveTab] = useState<"summary" | "rules" | "analysis">("analysis");

  const { factSummary, legalBases, detailedAnalysis } = result;

  const findCitationForBase = (citationId?: string, articleNumber?: number) => {
    if (!citations.length) return null;
    if (citationId) {
      const match = citations.find((c) => c.id === citationId);
      if (match) return match;
    }
    if (articleNumber) {
      const match = citations.find((c) => c.articleNumber === articleNumber);
      if (match) return match;
    }
    return null;
  };

  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
            <Scale className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Phân tích Tình huống Pháp lý
            </h4>
            <p className="text-xs text-slate-500 line-clamp-1">{factSummary.coreDispute}</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60">
          <ShieldCheck className="h-3 w-3" />
          IRAC Grounded
        </span>
      </div>

      {/* Tabs navigation */}
      <div className="flex border-b border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 p-1">
        <button
          onClick={() => setActiveTab("summary")}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all ${
            activeTab === "summary"
              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs"
              : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          }`}
        >
          <Users className="h-3.5 w-3.5" />
          <span>Tóm tắt sự kiện</span>
        </button>

        <button
          onClick={() => setActiveTab("rules")}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all ${
            activeTab === "rules"
              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs"
              : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>Căn cứ luật ({legalBases.length})</span>
        </button>

        <button
          onClick={() => setActiveTab("analysis")}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all ${
            activeTab === "analysis"
              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs"
              : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 text-amber-500" />
          <span>Phân tích chuyên sâu</span>
        </button>
      </div>

      {/* Tab 1: Summary */}
      {activeTab === "summary" && (
        <div className="space-y-4 p-4 text-xs">
          {/* Dispute alert */}
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-slate-800 dark:text-slate-200">
            <div className="flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-400">
              <AlertCircle className="h-4 w-4" />
              <span>Vấn đề tranh chấp cốt lõi</span>
            </div>
            <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-300">{factSummary.coreDispute}</p>
          </div>

          {/* Parties */}
          <div>
            <div className="font-semibold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-slate-500" />
              <span>Các chủ thể liên quan:</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {factSummary.parties.map((p, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white">{p.name}</span>
                    <span className="rounded bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                      {p.role}
                    </span>
                  </div>
                  {p.description && <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.description}</p>}
                </div>
              ))}
            </div>
          </div>

          {/* Events Timeline */}
          <div>
            <div className="font-semibold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              <span>Diễn biến sự việc mấu chốt:</span>
            </div>
            <ul className="space-y-2">
              {factSummary.keyEvents.map((event, idx) => (
                <li key={idx} className="flex items-start gap-2.5 text-slate-700 dark:text-slate-300">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-800 dark:text-slate-200">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed pt-0.5">{event}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Tab 2: Legal Bases */}
      {activeTab === "rules" && (
        <div className="space-y-3 p-4 text-xs">
          <p className="text-slate-500 dark:text-slate-400 text-[11px]">
            Các quy định trong hệ thống pháp luật điều chỉnh trực tiếp các hành vi và tranh chấp nêu trên:
          </p>

          <div className="space-y-2.5">
            {legalBases.map((rule, idx) => {
              const matchedCitation = findCitationForBase(rule.citationId, rule.articleNumber);
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/60 p-3 space-y-2 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {rule.documentTitle}
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        Điều {rule.articleNumber}: {rule.articleTitle}
                        {rule.clauseNumber ? ` (Khoản ${rule.clauseNumber})` : ""}
                      </div>
                    </div>
                    {matchedCitation && onSelectCitation && (
                      <button
                        onClick={() => onSelectCitation(matchedCitation)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-700 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 transition-colors shadow-2xs"
                      >
                        <span>Đối chiếu nguồn</span>
                        <ChevronRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                    {rule.keyPrinciple}
                  </p>

                  {rule.quote && (
                    <div className="rounded-lg border-l-2 border-slate-400 dark:border-slate-600 bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-slate-400 italic">
                      &ldquo;{rule.quote}&rdquo;
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 3: Detailed IRAC Analysis */}
      {activeTab === "analysis" && (
        <div className="space-y-4 p-4 text-xs leading-relaxed">
          {/* Issue */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/60 p-3">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1. Vấn đề pháp lý (Issue)
            </span>
            <p className="mt-1 font-semibold text-slate-900 dark:text-white">{detailedAnalysis.issue}</p>
          </div>

          {/* Application */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/60 p-3 space-y-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Áp dụng quy định & Đánh giá hành vi (Rule Application)
            </span>
            <FormattedAnalysisText content={detailedAnalysis.ruleApplication} />
          </div>

          {/* Conclusion */}
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 p-3.5 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <span>3. Kết luận pháp lý (Conclusion)</span>
            </div>
            <FormattedAnalysisText
              content={detailedAnalysis.conclusion}
              className="text-slate-800 dark:text-slate-200 font-medium"
            />
          </div>

          {/* Penalties / Sanctions (if any) */}
          {detailedAnalysis.penalties && detailedAnalysis.penalties.trim().length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-400">
                <Gavel className="h-4 w-4" />
                <span>4. Hình phạt / Chế tài phải chịu (nếu có)</span>
              </div>
              <FormattedAnalysisText
                content={detailedAnalysis.penalties}
                className="text-slate-800 dark:text-slate-200 font-medium"
              />
            </div>
          )}

          {/* Recommendations */}
          {detailedAnalysis.recommendations && detailedAnalysis.recommendations.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/40 p-3 space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1">
                <ArrowRight className="h-3 w-3" />
                Khuyến nghị hướng xử lý thực tế:
              </span>
              <ul className="space-y-1.5 pl-1">
                {detailedAnalysis.recommendations.map((rec, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-slate-700 dark:text-slate-300">
                    <span className="text-slate-400 font-bold">•</span>
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
