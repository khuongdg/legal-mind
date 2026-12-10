import React, { useState, useMemo } from "react";
import {
  X,
  ExternalLink,
  ShieldCheck,
  BookOpen,
  Calendar,
  Copy,
  Check,
} from "lucide-react";
import type { Citation } from "@legal-mind/legal-schemas";

interface CitationDrawerProps {
  citation: Citation | null;
  onClose: () => void;
}

interface FormattedLine {
  type: "title" | "clause" | "point" | "dash" | "normal";
  text: string;
}

export const CitationDrawer: React.FC<CitationDrawerProps> = ({ citation, onClose }) => {
  const [copied, setCopied] = useState(false);

  const lines = useMemo<FormattedLine[]>(() => {
    if (!citation?.contentSnippet) return [];
    let text = citation.contentSnippet.trim().replace(/^[“"']+|[”"']+$/g, "").trim();

    if (citation.clauseNumber) {
      text = text
        .replace(new RegExp(`^Điều\\s+${citation.articleNumber}[a-zđ]?(?:\\.|\\s)[^\\n]*\\n?`, "i"), "")
        .trimStart();
    }

    // 1. Tách dòng cho tiêu đề Điều nếu dính liền với Khoản 1
    text = text.replace(
      /(Điều\s+\d+[a-z]?[\.:\s][^0-9\n]+?)(?=\s+[1-9]\d{0,1}\.)/gi,
      "$1\n"
    );

    // 2. Tách dòng cho các Khoản (1., 2., 3...)
    text = text.replace(
      /(?<=[^Điều\d\n]\s*)(?<!Điều\s+)(?<!tháng\s+)(?<!ngày\s+)\b([1-9]\d{0,1}\.)\s+(?=[A-ZĐÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ])/g,
      "\n$1 "
    );

    // 3. Tách dòng cho các Điểm a), b), c)...
    text = text.replace(
      /(?<=[\:;\.\,\s])\s*([a-zđ]\))\s+/gi,
      "\n$1 "
    );

    // 4. Tách dòng cho các gạch đầu dòng
    text = text.replace(
      /(?<=[\:;\.\s])\s*([-–]\s+)/g,
      "\n$1 "
    );

    // 5. Thu gọn tất cả khoảng cách dòng trống thừa thành đúng 1 dòng ngắt
    text = text.replace(/\n{2,}/g, "\n");

    return text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        if (/^Điều\s+\d+/i.test(line)) {
          return { type: "title", text: line };
        }
        if (/^[1-9]\d{0,1}\.\s+/.test(line)) {
          return { type: "clause", text: line };
        }
        if (/^[a-zđ]\)\s+/i.test(line)) {
          return { type: "point", text: line };
        }
        if (/^[-–]\s+/.test(line)) {
          return { type: "dash", text: line };
        }
        return { type: "normal", text: line };
      });
  }, [citation?.contentSnippet]);

  const rawCopyText = useMemo(() => {
    return lines.map((l) => l.text).join("\n");
  }, [lines]);

  if (!citation) return null;

  const handleCopy = () => {
    if (!rawCopyText) return;
    navigator.clipboard.writeText(rawCopyText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in">
      <div className="relative w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-6 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shrink-0">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {citation.documentType} • {citation.documentCode}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60">
                  <ShieldCheck className="h-3 w-3" />
                  {citation.status === "ACTIVE" ? "Còn hiệu lực" : citation.status}
                </span>
              </div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                {citation.documentTitle}
              </h3>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-white transition-colors"
            title="Đóng cửa sổ"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="mt-5 space-y-4 overflow-y-auto pr-1 flex-1">
          {/* Article badge */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3.5 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Điều khoản viện dẫn:</span>
              {citation.amendedBy && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                  Đã sửa đổi/bổ sung
                </span>
              )}
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              Điều {citation.articleNumber}. {citation.articleTitle} {citation.clauseNumber ? `(Khoản ${citation.clauseNumber})` : ""}
            </div>
            {citation.amendedBy && (
              <div className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                Căn cứ sửa đổi: {citation.amendedBy}
              </div>
            )}
          </div>

          {/* Quote Section */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Trích lục nguyên văn pháp luật:
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/60 text-xs font-medium transition-colors"
                title="Sao chép nội dung điều luật"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-slate-400" />
                    <span>Sao chép</span>
                  </>
                )}
              </button>
            </div>

            {/* Clean Plain Text View with indented points */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 sm:p-5 text-sm text-slate-800 dark:text-slate-200 leading-normal font-sans space-y-1.5">
              {lines.map((item, idx) => {
                if (item.type === "title") {
                  return (
                    <div key={idx} className="font-semibold text-slate-900 dark:text-white pb-1">
                      {item.text}
                    </div>
                  );
                }
                if (item.type === "clause") {
                  return (
                    <div key={idx} className="pt-2 first:pt-0">
                      {item.text}
                    </div>
                  );
                }
                if (item.type === "point") {
                  return (
                    <div key={idx} className="pl-5 sm:pl-6 text-slate-700 dark:text-slate-300">
                      {item.text}
                    </div>
                  );
                }
                if (item.type === "dash") {
                  return (
                    <div key={idx} className="pl-8 sm:pl-9 text-slate-700 dark:text-slate-300">
                      {item.text}
                    </div>
                  );
                }
                if (item.type === "normal") {
                  const firstClauseIdx = lines.findIndex((l) => l.type === "clause");
                  const isArticleLeadIn = firstClauseIdx > -1 && idx < firstClauseIdx;
                  return (
                    <div
                      key={idx}
                      className={
                        isArticleLeadIn
                          ? "text-slate-500 dark:text-slate-400 italic pb-1.5 border-b border-slate-200/70 dark:border-slate-800/80"
                          : undefined
                      }
                    >
                      {item.text}
                    </div>
                  );
                }
                return (
                  <div key={idx}>
                    {item.text}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 p-2.5 border border-slate-200/70 dark:border-slate-800">
              <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
              <span>
                {citation.amendedBy ? "Ban hành (sửa đổi): " : "Ban hành: "}{" "}
                <strong className="text-slate-700 dark:text-slate-200">{citation.issuedDate || "Theo luật định"}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 p-2.5 border border-slate-200/70 dark:border-slate-800">
              <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
              <span>
                {citation.amendedBy ? "Hiệu lực sửa đổi từ: " : "Hiệu lực từ: "}{" "}
                <strong className="text-slate-700 dark:text-slate-200">{citation.effectiveDate}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4 shrink-0">
          <a
            href={citation.officialUrl || "#"}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:underline"
          >
            <span>Mở văn bản tại cơ sở dữ liệu quốc gia</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            onClick={onClose}
            className="rounded-xl bg-slate-900 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors shadow-2xs"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
