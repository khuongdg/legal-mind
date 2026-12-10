import React, { useMemo, useState } from "react";
import {
  Clock,
  Search,
  Scale,
  ArrowUpRight,
  Calendar,
  Trash2,
  Pin,
  Pencil,
  Check,
  X,
  MessageSquare,
  RefreshCw,
  Plus,
  Bookmark,
} from "lucide-react";
import type { ChatSessionSummary } from "@legal-mind/legal-schemas";
import { formatHistoryDate } from "../lib/chatHistory";

interface LookupHistoryViewProps {
  sessions: ChatSessionSummary[];
  isLoading?: boolean;
  onSelectSession: (sessionId: string) => void;
  onStartNewChat: () => void;
  onDeleteSession: (sessionId: string) => void;
  onTogglePin: (sessionId: string, isPinned: boolean) => void;
  onRenameSession: (sessionId: string, title: string) => void;
  onClearAll: () => void;
  onRefresh?: () => void;
}

export const LookupHistoryView: React.FC<LookupHistoryViewProps> = ({
  sessions,
  isLoading = false,
  onSelectSession,
  onStartNewChat,
  onDeleteSession,
  onTogglePin,
  onRenameSession,
  onClearAll,
  onRefresh,
}) => {
  const [filter, setFilter] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [sortBy, setSortBy] = useState<"recent" | "citations">("recent");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const categories = useMemo(() => {
    const present = Array.from(
      new Set(sessions.map((s) => s.category).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "vi"));
    return ["ALL", "PINNED", ...present];
  }, [sessions]);

  const filteredItems = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = sessions.filter((item) => {
      const matchesFilter =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.lastMessagePreview.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.scope.toLowerCase().includes(q);

      const matchesCategory =
        selectedCategory === "ALL"
          ? true
          : selectedCategory === "PINNED"
            ? item.isPinned
            : item.category === selectedCategory;

      return matchesFilter && matchesCategory;
    });

    return [...list].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (sortBy === "citations" && b.citationsCount !== a.citationsCount) {
        return b.citationsCount - a.citationsCount;
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [sessions, filter, selectedCategory, sortBy]);

  const pinnedCount = useMemo(
    () => sessions.filter((s) => s.isPinned).length,
    [sessions]
  );
  const totalCitations = useMemo(
    () => sessions.reduce((sum, s) => sum + s.citationsCount, 0),
    [sessions]
  );

  const startEditing = (item: ChatSessionSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(item.id);
    setEditingTitle(item.title);
  };

  const saveEdit = (id: string, e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameSession(id, trimmed);
    }
    setEditingId(null);
  };

  const cancelEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(null);
  };

  return (
    <div className="max-w-4xl mx-auto py-6 px-4 space-y-6 w-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Clock className="h-5 w-5 text-slate-700 dark:text-slate-300" />
            Lịch sử tra cứu & tư vấn pháp lý
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Xem lại các phiên hỏi đáp đã lưu, căn cứ pháp lý đã trích dẫn và mở lại để tiếp tục thảo luận
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
              title="Làm mới lịch sử"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onStartNewChat}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors shadow-2xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Tra cứu mới</span>
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
            Tổng phiên tra cứu
          </div>
          <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
            {sessions.length}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
            Phiên đã ghim
          </div>
          <div className="text-lg font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            {pinnedCount}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
            Trích dẫn VBQPPL
          </div>
          <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
            {totalCitations}
          </div>
        </div>
      </div>

      {/* Search, Sort & Clear All */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Tìm theo tiêu đề, nội dung hoặc lĩnh vực..."
            className="w-full text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 pl-9 pr-8 py-2 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-400"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              title="Xóa từ khóa"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "recent" | "citations")}
            className="text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-3 py-2 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-slate-400"
          >
            <option value="recent">Sắp xếp: Mới nhất</option>
            <option value="citations">Sắp xếp: Nhiều trích dẫn</option>
          </select>

          {sessions.length > 0 && (
            confirmClearAll ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClearAll(false);
                  }}
                  className="px-2.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors"
                >
                  Xác nhận xóa
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Hủy
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              >
                Xóa tất cả
              </button>
            )
          )}
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              selectedCategory === cat
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-semibold shadow-2xs"
                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
            }`}
          >
            {cat === "PINNED" && <Bookmark className="h-3 w-3" />}
            <span>
              {cat === "ALL" ? "Tất cả lĩnh vực" : cat === "PINNED" ? "Đã ghim" : cat}
            </span>
          </button>
        ))}
      </div>

      {/* History Items */}
      <div className="space-y-3">
        {filteredItems.length > 0 ? (
          filteredItems.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                onClick={() => {
                  if (!isEditing) onSelectSession(item.id);
                }}
                className={`p-4 rounded-2xl border bg-white dark:bg-slate-900/90 hover:shadow-xs transition-all cursor-pointer group flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  item.isPinned
                    ? "border-amber-200/90 dark:border-amber-800/60 hover:border-amber-300"
                    : "border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                      {item.category}
                    </span>
                    {item.isPinned && (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 px-1.5 py-0.5 rounded-md flex items-center gap-1">
                        <Pin className="h-2.5 w-2.5" />
                        Đã ghim
                      </span>
                    )}
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatHistoryDate(item.updatedAt)}
                    </span>
                  </div>

                  {isEditing ? (
                    <div
                      className="flex items-center gap-2 pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveEdit(item.id);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        autoFocus
                        className="flex-1 text-sm font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-500"
                      />
                      <button
                        type="button"
                        onClick={(e) => saveEdit(item.id, e)}
                        className="p-1.5 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                        title="Lưu tiêu đề"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Hủy"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-slate-700 dark:group-hover:text-slate-200 line-clamp-1">
                      {item.title}
                    </h3>
                  )}

                  {item.lastMessagePreview && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {item.lastMessagePreview}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    <span className="flex items-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
                      {item.messageCount} tin nhắn
                    </span>
                    <span className="flex items-center gap-1">
                      <Scale className="h-3.5 w-3.5 text-slate-400" />
                      {item.citationsCount} trích dẫn VBQPPL
                    </span>
                  </div>
                </div>

                <div className="flex items-center sm:flex-col justify-between sm:items-end gap-2 shrink-0 pt-2 sm:pt-0">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin(item.id, !item.isPinned);
                      }}
                      className={`p-1.5 rounded-lg transition-colors ${
                        item.isPinned
                          ? "text-amber-500 bg-amber-50 dark:bg-amber-950/40"
                          : "text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      }`}
                      title={item.isPinned ? "Bỏ ghim" : "Ghim phiên tra cứu"}
                    >
                      <Pin className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => startEditing(item, e)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="Đổi tên phiên"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSession(item.id);
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="Xóa phiên hỏi đáp này"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <span className="hidden sm:flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300 group-hover:translate-x-0.5 transition-transform">
                    <span>Mở lại</span>
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-slate-800 dark:group-hover:text-white" />
                  </span>
                </div>
              </div>
            );
          })
        ) : sessions.length === 0 ? (
          <div className="py-16 px-4 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Clock className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Chưa có lịch sử tra cứu nào
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Các cuộc hội thoại hỏi đáp pháp luật của bạn sẽ tự động được lưu tại đây để tiện tra cứu và tiếp tục bất cứ lúc nào.
              </p>
            </div>
            <button
              type="button"
              onClick={onStartNewChat}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Bắt đầu hỏi đáp pháp lý</span>
            </button>
          </div>
        ) : (
          <div className="py-14 text-center space-y-2.5">
            <div className="text-xs text-slate-400">
              Không tìm thấy phiên tra cứu nào phù hợp với bộ lọc hiện tại.
            </div>
            <button
              type="button"
              onClick={() => {
                setFilter("");
                setSelectedCategory("ALL");
              }}
              className="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:underline"
            >
              Xóa bộ lọc
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
