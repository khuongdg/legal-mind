import React, { useState } from "react";
import {
  ChevronDown,
  Search,
  Bell,
  MessageSquare,
  PanelLeft,
  Scale,
  FileCheck2,
  PenTool,
  Clock,
  X,
  Send,
  Star,
  CheckCircle,
  ExternalLink,
  Database,
} from "lucide-react";
import type { NavTab } from "./Sidebar";

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenMobileSidebar: () => void;
  isSidebarCollapsed: boolean;
  onToggleSidebarCollapse: () => void;
  onOpenSearch: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  onOpenMobileSidebar,
  isSidebarCollapsed,
  onToggleSidebarCollapse,
  onOpenSearch,
}) => {
  const [showModeDropdown, setShowModeDropdown] = useState(false);
  const [showNotificationPopover, setShowNotificationPopover] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackSent, setFeedbackSent] = useState(false);

  const getTabLabel = (tab: NavTab) => {
    switch (tab) {
      case "chat":
        return "Hỏi đáp luật";
      case "contract":
        return "Rà soát hợp đồng";
      case "drafting":
        return "Tạo đơn từ";
      case "history":
        return "Lịch sử tra cứu";
      case "admin":
        return "Quản trị kho luật";
    }
  };

  const notifications = [
    {
      id: "notif-1",
      title: "Cập nhật Nghị định mới",
      desc: "Đã cập nhật hệ thống quy định thi hành Bộ luật Lao động 2026.",
      time: "2 giờ trước",
      unread: true,
    },
    {
      id: "notif-2",
      title: "Hồ sơ mẫu Khởi kiện Dân sự",
      desc: "Bổ sung 5 mẫu đơn tranh chấp thương mại & đất đai.",
      time: "1 ngày trước",
      unread: false,
    },
  ];

  const handleSendFeedback = () => {
    if (!feedbackText.trim()) return;
    setFeedbackSent(true);
    setTimeout(() => {
      setShowFeedbackModal(false);
      setFeedbackSent(false);
      setFeedbackText("");
    }, 1500);
  };

  return (
    <>
      <header className="h-14 border-b border-slate-100 dark:border-slate-800/80 px-4 sm:px-6 flex items-center justify-between bg-[#fbfaf7]/90 dark:bg-slate-950/80 backdrop-blur-md sticky top-0 z-30 select-none">
        {/* Left: Mobile hamburger or sidebar expand + Mode dropdown */}
        <div className="flex items-center gap-3">
          {/* Mobile hamburger */}
          <button
            onClick={onOpenMobileSidebar}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 dark:text-slate-400 transition-colors"
            title="Mở thanh điều hướng"
          >
            <PanelLeft className="h-5 w-5" />
          </button>

          {/* Desktop expand button if sidebar is collapsed */}
          {isSidebarCollapsed && (
            <button
              onClick={onToggleSidebarCollapse}
              className="hidden lg:flex p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 dark:text-slate-400 transition-colors"
              title="Mở thanh bên"
            >
              <PanelLeft className="h-5 w-5" />
            </button>
          )}

          {/* Mode Dropdown "Hỏi đáp luật v" */}
          <div className="relative">
            <button
              onClick={() => setShowModeDropdown(!showModeDropdown)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
            >
              <span>{getTabLabel(activeTab)}</span>
              <ChevronDown className="h-4 w-4 text-slate-400 transition-transform duration-200" />
            </button>

            {showModeDropdown && (
              <div className="absolute left-0 mt-1.5 w-52 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-1.5 shadow-xl z-50 text-xs font-medium">
                <button
                  onClick={() => {
                    onSelectTab("chat");
                    setShowModeDropdown(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 ${
                    activeTab === "chat"
                      ? "text-slate-900 dark:text-white font-bold bg-slate-50 dark:bg-slate-700/50"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Scale className="h-4 w-4 text-slate-500" />
                  <span>Hỏi đáp luật (RAG)</span>
                </button>
                <button
                  onClick={() => {
                    onSelectTab("contract");
                    setShowModeDropdown(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 ${
                    activeTab === "contract"
                      ? "text-slate-900 dark:text-white font-bold bg-slate-50 dark:bg-slate-700/50"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <FileCheck2 className="h-4 w-4 text-slate-500" />
                  <span>Rà soát hợp đồng</span>
                </button>
                <button
                  onClick={() => {
                    onSelectTab("drafting");
                    setShowModeDropdown(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 ${
                    activeTab === "drafting"
                      ? "text-slate-900 dark:text-white font-bold bg-slate-50 dark:bg-slate-700/50"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <PenTool className="h-4 w-4 text-slate-500" />
                  <span>Tạo đơn từ pháp lý</span>
                </button>
                <button
                  onClick={() => {
                    onSelectTab("history");
                    setShowModeDropdown(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 ${
                    activeTab === "history"
                      ? "text-slate-900 dark:text-white font-bold bg-slate-50 dark:bg-slate-700/50"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-4 w-4 text-slate-500" />
                  <span>Lịch sử tra cứu</span>
                </button>
                <button
                  onClick={() => {
                    onSelectTab("admin");
                    setShowModeDropdown(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 ${
                    activeTab === "admin"
                      ? "text-slate-900 dark:text-white font-bold bg-slate-50 dark:bg-slate-700/50"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Database className="h-4 w-4 text-slate-500" />
                  <span>Quản trị kho luật</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Search, Notifications, Feedback */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Quick Search */}
          <button
            onClick={onOpenSearch}
            className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Tìm kiếm văn bản hoặc phiên hỏi đáp (Ctrl+K)"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Tìm kiếm</span>
          </button>

          {/* Notifications */}
          <div className="relative">
            <button
              onClick={() => setShowNotificationPopover(!showNotificationPopover)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors relative"
              title="Thông báo"
            >
              <Bell className="h-4 w-4" />
              <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-950" />
            </button>

            {showNotificationPopover && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 shadow-xl z-50 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-700 font-semibold text-slate-800 dark:text-slate-200">
                  <span>Thông báo hệ thống</span>
                  <span className="text-[10px] text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full">
                    2 mới
                  </span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-700/60 mt-1 max-h-60 overflow-y-auto">
                  {notifications.map((n) => (
                    <div key={n.id} className="py-2.5 text-left">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {n.title}
                        </span>
                        <span className="text-[10px] text-slate-400">{n.time}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {n.desc}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Feedback "💬 Góp ý" button */}
          <button
            onClick={() => setShowFeedbackModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/80 shadow-2xs transition-all active:scale-[0.98]"
          >
            <MessageSquare className="h-3.5 w-3.5 text-slate-500" />
            <span>Góp ý</span>
          </button>
        </div>
      </header>

      {/* Feedback Dialog */}
      {showFeedbackModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  <MessageSquare className="h-4 w-4" />
                </div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Đóng góp ý kiến cho Legal Mind
                </h3>
              </div>
              <button
                onClick={() => setShowFeedbackModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {feedbackSent ? (
              <div className="py-8 text-center space-y-2">
                <CheckCircle className="h-10 w-10 text-emerald-500 mx-auto animate-bounce" />
                <h4 className="font-bold text-slate-900 dark:text-white text-sm">
                  Cảm ơn góp ý của bạn!
                </h4>
                <p className="text-xs text-slate-500">
                  Đội ngũ phát triển Legal Mind sẽ ghi nhận để nâng cao chất lượng phản hồi pháp lý.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Ý kiến của bạn về độ chính xác của trích dẫn luật hoặc trải nghiệm giao diện sẽ giúp hệ thống hoàn thiện hơn:
                </p>
                <textarea
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  placeholder="Nhập nội dung đóng góp của bạn..."
                  rows={4}
                  className="w-full text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-400/20"
                />
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    onClick={() => setShowFeedbackModal(false)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Hủy
                  </button>
                  <button
                    onClick={handleSendFeedback}
                    disabled={!feedbackText.trim()}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
                  >
                    <span>Gửi góp ý</span>
                    <Send className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

