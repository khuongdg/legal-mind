import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Clock,
  BookOpen,
  ExternalLink,
  Search,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  GitCommit,
  Filter,
} from "lucide-react";

const STRUCTURAL_LINE_START =
  /^(?:Điều\s+\d+|CHƯƠNG\s+|MỤC\s+|TIỂU\s+MỤC\s+|PHẦN\s+|\d+[a-zđ]?\.\s+|[a-zđ]\)\s+|[-–•]\s+)/i;

function unwrapSoftLineBreaks(raw: string): string {
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const out: string[] = [];
  for (const line of lines) {
    if (!line) continue;
    if (out.length === 0) {
      out.push(line);
      continue;
    }
    const prev = out[out.length - 1];
    const isStructuralNext = STRUCTURAL_LINE_START.test(line);
    const prevEndsWithColon = /:\s*$/.test(prev);
    const prevEndsSentence = /[.;!?]\s*$/.test(prev);
    const nextStartsUpper = /^[A-ZĐÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ]/.test(line);

    if (isStructuralNext || prevEndsWithColon || (prevEndsSentence && nextStartsUpper)) {
      out.push(line);
    } else {
      out[out.length - 1] = `${prev} ${line}`;
    }
  }
  return out.join("\n");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripArticleHeader(
  content: string,
  articleCode: string | number,
  articleTitle?: string | null
): string {
  const codePattern = escapeRegExp(String(articleCode));
  const title = (articleTitle || "").trim();
  if (title) {
    const titlePattern = escapeRegExp(title).replace(/\s+/g, "\\s+");
    const withTitleRegex = new RegExp(
      `^Điều\\s+${codePattern}\\s*[.\\-–:]?\\s*${titlePattern}\\s*[.\\-–:]?\\s*`,
      "i"
    );
    if (withTitleRegex.test(content)) {
      return content.replace(withTitleRegex, "").trimStart();
    }
  }
  // Fallback: only strip if header is on its own line followed by a newline
  const lineHeaderRegex = new RegExp(`^Điều\\s+${codePattern}(?:\\.|\\s)[^\\n]*\\n`, "i");
  return content.replace(lineHeaderRegex, "").trimStart();
}

interface TimelineChange {
  articleNumber: number;
  articleCode?: string;
  articleTitle: string;
  clauseNumber: string | null;
  pointLetter: string | null;
  action: "MODIFIED" | "ADDED" | "ABOLISHED";
  effectiveFrom: string;
  rawInstruction: string | null;
  newContent: string | null;
  oldContent: string | null;
}

interface TimelineMilestone {
  kind: "BASE" | "AMENDMENT";
  sourceId: string | null;
  codeNumber: string;
  title: string;
  issuedDate: string;
  effectiveDate: string;
  officialUrl: string;
  changes: TimelineChange[];
}

interface ArticleClauseItem {
  id: string;
  clauseNumber: string | null;
  content: string;
  isLatest: boolean;
  amendmentAction: string;
  amendedByDocCode: string | null;
  effectiveFrom: string;
  effectiveTo: string;
}

interface LawArticleItem {
  articleNumber: number;
  articleCode?: string;
  articleTitle: string;
  contextPrefix: string;
  clauses: ArticleClauseItem[];
}

interface LawDetailResponse {
  ok: boolean;
  error?: string;
  document?: {
    id: string;
    title: string;
    codeNumber: string;
    documentType: string;
    issuingAuthority: string | null;
    issuedDate: string;
    effectiveDate: string;
    status: string;
    officialUrl: string;
  };
  timeline?: TimelineMilestone[];
  articles?: LawArticleItem[];
}

interface LawTimelineModalProps {
  lawId: string | null;
  onClose: () => void;
}

export const LawTimelineModal: React.FC<LawTimelineModalProps> = ({ lawId, onClose }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<LawDetailResponse | null>(null);
  const [activeTab, setActiveTab] = useState<"timeline" | "articles">("timeline");
  const [searchTerm, setSearchTerm] = useState("");
  const [onlyAmendedArticles, setOnlyAmendedArticles] = useState(false);

  useEffect(() => {
    if (!lawId) {
      setDetail(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSearchTerm("");
    setOnlyAmendedArticles(false);

    fetch(`/api/admin/laws/${encodeURIComponent(lawId)}/detail`)
      .then(async (res) => {
        const data = (await res.json()) as LawDetailResponse;
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Không thể tải chi tiết văn bản.");
        }
        if (!cancelled) {
          setDetail(data);
          // Nếu luật chưa có đợt sửa đổi nào thì mặc định mở tab Nội dung bộ luật
          const hasAmendments = (data.timeline?.length ?? 0) > 1;
          setActiveTab(hasAmendments ? "timeline" : "articles");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Lỗi kết nối máy chủ.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [lawId]);

  const filteredArticles = useMemo(() => {
    const articles = detail?.articles ?? [];
    const q = searchTerm.trim().toLowerCase();
    return articles.filter((art) => {
      if (onlyAmendedArticles) {
        const hasChange = art.clauses.some((c) => c.amendmentAction !== "ORIGINAL");
        if (!hasChange) return false;
      }
      if (!q) return true;
      const artHeader = `điều ${art.articleNumber} ${art.articleTitle}`.toLowerCase();
      if (artHeader.includes(q) || String(art.articleNumber) === q) return true;
      return art.clauses.some((c) => c.content.toLowerCase().includes(q));
    });
  }, [detail?.articles, searchTerm, onlyAmendedArticles]);

  if (!lawId) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-5">
      <div className="relative w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                {detail?.document?.codeNumber || lawId}
              </span>
              {detail?.document?.issuedDate && <span>Ban hành: {detail.document.issuedDate}</span>}
              {detail?.document?.effectiveDate && <span>Hiệu lực: {detail.document.effectiveDate}</span>}
              {detail?.document?.officialUrl && (
                <a
                  href={detail.document.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                >
                  VBPL <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-1.5">
              {detail?.document?.title || "Chi tiết văn bản pháp luật"}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        {detail && !loading && !error && (
          <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0 bg-slate-50/50 dark:bg-slate-950/30">
            <button
              type="button"
              onClick={() => setActiveTab("timeline")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === "timeline"
                  ? "border-purple-600 text-purple-700 dark:text-purple-300"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Mốc thời gian sửa đổi ({Math.max((detail.timeline?.length ?? 1) - 1, 0)})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("articles")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === "articles"
                  ? "border-slate-900 dark:border-white text-slate-900 dark:text-white"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Nội dung bộ luật (
              {detail.articles?.filter((a) => a.clauses.some((c) => c.isLatest)).length ?? 0} điều)
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col">
          {loading ? (
            <div className="flex-1 overflow-y-auto px-5 py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span className="text-xs">Đang tải lịch sử sửa đổi và nội dung điều luật...</span>
            </div>
          ) : error ? (
            <div className="flex-1 overflow-y-auto p-5">
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            </div>
          ) : activeTab === "timeline" && detail?.timeline ? (
            <div className="flex-1 overflow-y-auto p-5">
              <div className="relative pl-6 space-y-6 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800">
              {detail.timeline.map((milestone, idx) => {
                const modCount = milestone.changes.filter((c) => c.action === "MODIFIED").length;
                const addCount = milestone.changes.filter((c) => c.action === "ADDED").length;
                const abolCount = milestone.changes.filter((c) => c.action === "ABOLISHED").length;
                return (
                  <div key={`${milestone.codeNumber}-${idx}`} className="relative">
                    <span
                      className={`absolute -left-6 top-1 h-5 w-5 rounded-full border-2 border-white dark:border-slate-900 flex items-center justify-center ${
                        milestone.kind === "BASE"
                          ? "bg-emerald-500 text-white"
                          : "bg-purple-600 text-white"
                      }`}
                    >
                      {milestone.kind === "BASE" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <GitCommit className="h-3 w-3" />
                      )}
                    </span>

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                              Hiệu lực: {milestone.effectiveDate || "Chưa rõ"}
                            </span>
                            <span className="text-xs font-mono font-semibold text-purple-700 dark:text-purple-300">
                              {milestone.codeNumber}
                            </span>
                            {milestone.officialUrl && (
                              <a
                                href={milestone.officialUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                Nguồn <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                          <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                            {milestone.title}
                          </div>
                        </div>

                        {milestone.kind === "AMENDMENT" && (
                          <div className="flex flex-wrap gap-1.5 text-[11px] font-medium">
                            {modCount > 0 && (
                              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                {modCount} sửa đổi
                              </span>
                            )}
                            {addCount > 0 && (
                              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                {addCount} bổ sung
                              </span>
                            )}
                            {abolCount > 0 && (
                              <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300">
                                {abolCount} bãi bỏ
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {milestone.changes.length > 0 && (
                        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                          {milestone.changes.map((chg, cIdx) => (
                            <div
                              key={cIdx}
                              className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-semibold text-slate-800 dark:text-slate-100">
                                  Điều {chg.articleCode ?? chg.articleNumber}
                                  {chg.clauseNumber ? `, Khoản ${chg.clauseNumber}` : ""}
                                  {chg.pointLetter ? `, Điểm ${chg.pointLetter}` : ""} — {chg.articleTitle}
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    chg.action === "MODIFIED"
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                      : chg.action === "ADDED"
                                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                        : "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"
                                  }`}
                                >
                                  {chg.action === "MODIFIED"
                                    ? "Sửa đổi"
                                    : chg.action === "ADDED"
                                      ? "Bổ sung"
                                      : "Bãi bỏ"}
                                </span>
                              </div>

                              {chg.rawInstruction && (
                                <div className="text-[11px] italic text-slate-500 dark:text-slate-400">
                                  {chg.rawInstruction}
                                </div>
                              )}

                              {chg.oldContent && (
                                <div className="rounded border border-red-200/70 dark:border-red-900/50 bg-red-50/60 dark:bg-red-950/20 p-2 text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                                  <span className="font-semibold text-red-700 dark:text-red-400 block mb-0.5">
                                    {chg.action === "ABOLISHED" ? "Nội dung bị bãi bỏ:" : "Nội dung cũ:"}
                                  </span>
                                  {unwrapSoftLineBreaks(chg.oldContent)}
                                </div>
                              )}

                              {chg.newContent && (
                                <div className="rounded border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 p-2 text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400 block mb-0.5">
                                    {chg.action === "ADDED" ? "Nội dung bổ sung mới:" : "Nội dung mới:"}
                                  </span>
                                  {unwrapSoftLineBreaks(chg.newContent)}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="px-5 pt-4 pb-3 bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row gap-2 shrink-0">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Tìm theo số Điều (vd: 4, 28) hoặc từ khóa..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setOnlyAmendedArticles((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
                    onlyAmendedArticles
                      ? "bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-700"
                      : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" />
                  Chỉ Điều có sửa đổi/bãi bỏ
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
                {filteredArticles.map((art) => {
                  const isArticleAbolished =
                    art.clauses.length > 0 && art.clauses.every((c) => c.amendmentAction === "ABOLISHED");
                  const hasNumberedClauses = art.clauses.some((c) => c.clauseNumber !== null);
                  const stripTitleRegex = new RegExp(
                    `^Điều\\s+${art.articleCode ?? art.articleNumber}(?:\\.|\\s)[^\\n]*\\n?`,
                    "i"
                  );

                  let articleIntro: string | null = null;
                  let displayClauses = art.clauses;

                  // Trường hợp 1: DB đã tách riêng chunk câu dẫn (clauseNumber === null) bên cạnh các Khoản có số
                  const separateIntroChunk = hasNumberedClauses
                    ? art.clauses.find((c) => c.clauseNumber === null)
                    : undefined;
                  if (separateIntroChunk) {
                    const cleanedIntro = separateIntroChunk.content.replace(stripTitleRegex, "").trim();
                    if (cleanedIntro) articleIntro = cleanedIntro;
                    displayClauses = art.clauses.filter((c) => c.id !== separateIntroChunk.id);
                  } else if (hasNumberedClauses && art.clauses[0]?.clauseNumber === "1") {
                    // Trường hợp 2: dữ liệu cũ chưa re-ingest còn dính câu dẫn ở đầu Khoản 1
                    const cleanedFirst = art.clauses[0].content.replace(stripTitleRegex, "").trimStart();
                    const splitMatch = cleanedFirst.match(/^([\s\S]+?)\n+(1\.\s+[\s\S]*)$/);
                    if (splitMatch) {
                      articleIntro = splitMatch[1].trim();
                      displayClauses = [
                        { ...art.clauses[0], content: splitMatch[2].trimStart() },
                        ...art.clauses.slice(1),
                      ];
                    }
                  }

                  return (
                  <div
                    key={art.articleCode ?? art.articleNumber}
                    className={`rounded-xl border p-4 space-y-2.5 ${
                      isArticleAbolished
                        ? "border-red-200/80 dark:border-red-900/50 bg-red-50/20 dark:bg-red-950/10"
                        : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        className={`text-sm font-bold ${
                          isArticleAbolished
                            ? "text-slate-400 dark:text-slate-500 line-through"
                            : "text-slate-900 dark:text-white"
                        }`}
                      >
                        Điều {art.articleCode ?? art.articleNumber}. {art.articleTitle}
                      </div>
                      {isArticleAbolished && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                          Đã bãi bỏ toàn bộ
                        </span>
                      )}
                    </div>
                    {articleIntro && (
                      <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {articleIntro}
                      </div>
                    )}
                    <div className="space-y-2">
                      {displayClauses.map((cl) => {
                        const isAbolished = cl.amendmentAction === "ABOLISHED";
                        const isModified = cl.amendmentAction === "MODIFIED";
                        const isAdded = cl.amendmentAction === "ADDED";
                        return (
                          <div
                            key={cl.id}
                            className={`rounded-lg p-2.5 text-xs whitespace-pre-wrap leading-relaxed border ${
                              isAbolished
                                ? "bg-red-50/40 dark:bg-red-950/15 border-red-200/60 dark:border-red-900/40 text-slate-400 line-through"
                                : isModified
                                  ? "bg-amber-50/50 dark:bg-amber-950/20 border-amber-200/70 dark:border-amber-800/50 text-slate-800 dark:text-slate-200"
                                  : isAdded
                                    ? "bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200/70 dark:border-emerald-800/50 text-slate-800 dark:text-slate-200"
                                    : "bg-slate-50/60 dark:bg-slate-950/30 border-slate-200/60 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                            }`}
                          >
                            {cl.amendmentAction !== "ORIGINAL" && (
                              <div className="mb-1 flex flex-wrap items-center gap-1.5 no-underline" style={{ textDecoration: "none" }}>
                                <span
                                  className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    isAbolished
                                      ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                                      : isModified
                                        ? "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                                        : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  }`}
                                >
                                  {isAbolished
                                    ? `Đã bãi bỏ bởi ${cl.amendedByDocCode}`
                                    : isModified
                                      ? `Sửa đổi bởi ${cl.amendedByDocCode}`
                                      : `Bổ sung bởi ${cl.amendedByDocCode}`}
                                  {(cl.effectiveFrom || cl.effectiveTo) &&
                                    ` (${cl.effectiveFrom || cl.effectiveTo})`}
                                </span>
                              </div>
                            )}
                            {unwrapSoftLineBreaks(
                              stripArticleHeader(
                                cl.content,
                                art.articleCode ?? art.articleNumber,
                                art.articleTitle
                              )
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  );
                })}
                {filteredArticles.length === 0 && (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Không tìm thấy Điều luật nào khớp với bộ lọc.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

