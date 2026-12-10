import React, { useState } from "react";
import { Search, X, BookOpen, MessageSquare, ArrowRight, Scale, Clock } from "lucide-react";

import type { ChatSessionSummary } from "@legal-mind/legal-schemas";

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectQuery: (query: string) => void;
  sessions?: ChatSessionSummary[];
  onSelectSession?: (sessionId: string) => void;
}

const SEARCH_SUGGESTIONS = [
  {
    category: "Văn bản quy phạm pháp luật",
    items: [
      { title: "Bộ luật Lao động 2019 (Luật số 45/2019/QH14)", desc: "Quy định về quyền đơn phương chấm dứt HĐLĐ, thời hạn báo trước, tiền lương, BHXH." },
      { title: "Bộ luật Dân sự 2015 (Luật số 91/2015/QH13)", desc: "Hợp đồng vay tài sản, lãi suất tối đa 20%/năm, bồi thường thiệt hại ngoài hợp đồng." },
      { title: "Luật Thương mại 2005 (Luật số 36/2005/QH11)", desc: "Phạt vi phạm hợp đồng tối đa 8%, bồi thường thiệt hại thương mại." },
      { title: "Luật Doanh nghiệp 2020 (Luật số 59/2020/QH14)", desc: "Hồ sơ, trình tự thành lập công ty TNHH, quyền và nghĩa vụ thành viên góp vốn." },
    ],
  },
  {
    category: "Chủ đề phổ biến",
    items: [
      { title: "Nghỉ việc cần báo trước bao nhiêu ngày?", desc: "30 ngày với HĐLĐ xác định thời hạn, 45 ngày với không xác định thời hạn." },
      { title: "Cần lưu ý gì khi ký hợp đồng thuê nhà?", desc: "Tiền cọc, điều kiện hoàn cọc, sửa chữa hư hỏng, đơn phương chấm dứt hợp đồng." },
      { title: "Thành lập công ty TNHH cần những giấy tờ gì?", desc: "Giấy đề nghị ĐKKD, điều lệ công ty, CCCD người đại diện pháp luật." },
    ],
  },
];

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  onSelectQuery,
  sessions = [],
  onSelectSession,
}) => {
  const [query, setQuery] = useState("");

  if (!isOpen) return null;

  const qLower = query.trim().toLowerCase();
  const matchingSessions = sessions
    .filter(
      (s) =>
        !qLower ||
        s.title.toLowerCase().includes(qLower) ||
        s.lastMessagePreview.toLowerCase().includes(qLower) ||
        s.category.toLowerCase().includes(qLower)
    )
    .slice(0, 4);

  const filteredCategories = SEARCH_SUGGESTIONS.map((cat) => ({
    ...cat,
    items: cat.items.filter(
      (item) =>
        item.title.toLowerCase().includes(query.toLowerCase()) ||
        item.desc.toLowerCase().includes(query.toLowerCase())
    ),
  })).filter((cat) => cat.items.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4 bg-slate-950/40 backdrop-blur-xs animate-in fade-in">
      <div className="relative w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Search Input Bar */}
        <div className="flex items-center px-4 border-b border-slate-200 dark:border-slate-800">
          <Search className="h-5 w-5 text-slate-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm kiếm văn bản luật, điều khoản hoặc câu hỏi mẫu..."
            autoFocus
            className="w-full py-4 px-3 text-sm bg-transparent outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
          />
          {query ? (
            <button
              onClick={() => setQuery("")}
              className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-block text-[10px] font-mono border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5 text-slate-400">
              ESC
            </kbd>
          )}
        </div>

        {/* Search Results List */}
        <div className="max-h-[60vh] overflow-y-auto p-4 space-y-4">
          {matchingSessions.length > 0 && onSelectSession && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider px-1">
                Lịch sử tra cứu gần đây
              </div>
              <div className="space-y-1">
                {matchingSessions.map((session) => (
                  <button
                    key={session.id}
                    onClick={() => {
                      onSelectSession(session.id);
                      onClose();
                    }}
                    className="w-full text-left p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/80 border border-transparent hover:border-slate-200 dark:hover:border-slate-700/60 transition-all flex items-start justify-between gap-3 group"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 group-hover:text-slate-900 dark:group-hover:text-white flex items-center gap-2">
                        <Clock className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-300 shrink-0" />
                        <span className="truncate">{session.title}</span>
                      </div>
                      {session.lastMessagePreview && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                          {session.lastMessagePreview}
                        </p>
                      )}
                    </div>
                    <ArrowRight className="h-4 w-4 text-slate-300 group-hover:text-slate-600 dark:text-slate-600 dark:group-hover:text-slate-300 shrink-0 mt-1 transition-transform group-hover:translate-x-0.5" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {filteredCategories.length > 0 || matchingSessions.length > 0 ? (
            filteredCategories.map((cat, idx) => (
              <div key={idx} className="space-y-2">
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider px-1">
                  {cat.category}
                </div>
                <div className="space-y-1">
                  {cat.items.map((item, itemIdx) => (
                    <button
                      key={itemIdx}
                      onClick={() => {
                        onSelectQuery(item.title);
                        onClose();
                      }}
                      className="w-full text-left p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/80 border border-transparent hover:border-slate-200 dark:hover:border-slate-700/60 transition-all flex items-start justify-between gap-3 group"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 group-hover:text-slate-900 dark:group-hover:text-white flex items-center gap-2">
                          <Scale className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-300 shrink-0" />
                          <span className="truncate">{item.title}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                          {item.desc}
                        </p>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-300 group-hover:text-slate-600 dark:text-slate-600 dark:group-hover:text-slate-300 shrink-0 mt-1 transition-transform group-hover:translate-x-0.5" />
                    </button>
                  ))}
                </div>
              </div>
            ))
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              Không tìm thấy kết quả phù hợp cho &ldquo;{query}&rdquo;. Thử tìm với từ khóa chung như &ldquo;lao động&rdquo;, &ldquo;hợp đồng&rdquo;, hoặc &ldquo;doanh nghiệp&rdquo;.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex items-center justify-between text-[11px] text-slate-400">
          <span>Nhấn Enter hoặc chọn để bắt đầu tra cứu</span>
          <button
            onClick={onClose}
            className="hover:text-slate-600 dark:hover:text-slate-200 font-medium"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};

