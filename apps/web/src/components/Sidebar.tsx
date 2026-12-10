import React, { useState } from "react";
import {
  Scale,
  Plus,
  MessageSquare,
  FileCheck2,
  PenTool,
  Clock,
  MoreHorizontal,
  Settings,
  Sun,
  Moon,
  ChevronDown,
  PanelLeftClose,
  PanelLeft,
  X,
  Sparkles,
  Check,
  UserCheck,
  LogOut,
  Sliders,
  Shield,
  HelpCircle,
  Database,
  Pin,
  Trash2,
} from "lucide-react";
import type { ChatSessionSummary } from "@legal-mind/legal-schemas";

export type NavTab = "chat" | "contract" | "drafting" | "history" | "admin";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onNewChat: () => void;
  sessions: ChatSessionSummary[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onClearHistory: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onNewChat,
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onClearHistory,
  isOpenMobile,
  onCloseMobile,
  isCollapsed,
  onToggleCollapse,
  theme,
  onToggleTheme,
  onOpenSettings,
}) => {
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showRecentMenu, setShowRecentMenu] = useState(false);

  const navItems = [
    {
      id: "chat" as NavTab,
      label: "Hỏi đáp luật",
      icon: Scale,
    },
    {
      id: "contract" as NavTab,
      label: "Rà soát hợp đồng",
      icon: FileCheck2,
    },
    {
      id: "drafting" as NavTab,
      label: "Tạo đơn từ",
      icon: PenTool,
    },
    {
      id: "history" as NavTab,
      label: "Lịch sử tra cứu",
      icon: Clock,
    },
    {
      id: "admin" as NavTab,
      label: "Quản trị kho luật",
      icon: Database,
    },
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#fbfbfc] dark:bg-slate-900 border-r border-slate-200/90 dark:border-slate-800 text-slate-800 dark:text-slate-200 select-none">
      {/* Top Header: Logo + Collapse Button */}
      <div className="flex items-center justify-between px-4 h-14 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-bold shadow-xs">
            <Scale className="h-4.5 w-4.5" />
          </div>
          <span className="font-bold text-base tracking-tight text-slate-900 dark:text-white">
            Legal Mind
          </span>
        </div>

        <div className="flex items-center gap-1">
          {/* Desktop collapse toggle */}
          <button
            onClick={onToggleCollapse}
            className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-300 transition-colors"
            title={isCollapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
          >
            <PanelLeftClose className="h-4.5 w-4.5" />
          </button>

          {/* Mobile close button */}
          <button
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Đóng thanh bên"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Action: New Chat button */}
      <div className="p-3">
        <button
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 font-medium text-xs sm:text-sm hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 shadow-2xs transition-all active:scale-[0.99]"
        >
          <Plus className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          <span>Cuộc hội thoại mới</span>
        </button>
      </div>

      {/* Main Navigation */}
      <div className="px-3 py-1 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                isActive
                  ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold shadow-2xs"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Icon
                className={`h-4.5 w-4.5 shrink-0 ${
                  isActive
                    ? "text-slate-900 dark:text-white"
                    : "text-slate-400 dark:text-slate-500"
                }`}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Divider */}
      <div className="my-2 border-t border-slate-200/70 dark:border-slate-800" />

      {/* Section: Gần đây (Recent Chats) */}
      <div className="flex-1 px-3 py-1 overflow-y-auto space-y-1">
        <div className="flex items-center justify-between px-2 py-1 text-xs font-semibold text-slate-400 dark:text-slate-500">
          <span>Gần đây</span>
          <div className="relative">
            <button
              onClick={() => setShowRecentMenu(!showRecentMenu)}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 transition-colors"
              title="Tùy chọn lịch sử"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            {showRecentMenu && (
              <div className="absolute right-0 top-6 z-30 w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-1 shadow-lg text-xs text-slate-700 dark:text-slate-200">
                <button
                  onClick={() => {
                    setShowRecentMenu(false);
                    onSelectTab("history");
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2"
                >
                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                  <span>Xem toàn bộ lịch sử</span>
                </button>
                <button
                  onClick={() => {
                    setShowRecentMenu(false);
                    onClearHistory();
                  }}
                  disabled={sessions.length === 0}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2 text-rose-600 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa tất cả lịch sử</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {sessions.length > 0 ? (
          sessions.slice(0, 15).map((session) => {
            const isSelected = activeTab === "chat" && activeSessionId === session.id;
            return (
              <div
                key={session.id}
                className={`group flex items-center gap-1.5 rounded-lg transition-colors ${
                  isSelected
                    ? "bg-slate-200/75 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/60"
                }`}
              >
                <button
                  onClick={() => {
                    onSelectSession(session.id);
                    onCloseMobile();
                  }}
                  className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 text-xs text-left"
                  title={session.title}
                >
                  {session.isPinned ? (
                    <Pin className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  ) : (
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-300" />
                  )}
                  <span className="truncate">{session.title}</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteSession(session.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1.5 mr-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-opacity"
                  title="Xóa cuộc hội thoại"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            );
          })
        ) : (
          <div className="px-2.5 py-4 text-[11px] text-slate-400 dark:text-slate-500 text-center">
            Chưa có cuộc hội thoại nào
          </div>
        )}
      </div>

      {/* Sidebar Footer: User profile & quick controls */}
      <div className="p-3 border-t border-slate-200/80 dark:border-slate-800 bg-[#f8f9fa] dark:bg-slate-900/90 relative">
        {/* User Profile Card */}
        <div className="relative">
          <button
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="w-full flex items-center justify-between p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 dark:bg-slate-700 font-bold text-xs text-slate-700 dark:text-slate-200">
                HN
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                  Luật sư Hoàng Nam
                </div>
                <div className="mt-0.5">
                  <span className="inline-block text-[10px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 px-1.5 py-0.2 rounded leading-tight">
                    Gói Pro
                  </span>
                </div>
              </div>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
          </button>

          {/* User Profile Dropdown Menu */}
          {showUserMenu && (
            <div className="absolute bottom-full left-0 right-0 mb-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 shadow-xl z-40 text-xs">
              <div className="border-b border-slate-100 dark:border-slate-700 pb-2 mb-2">
                <div className="font-bold text-slate-900 dark:text-white">
                  Hoàng Nam (Luật sư)
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  hoangnam.law@legalmind.vn
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/60 p-2 rounded-lg">
                  <span>Hạn gói Pro:</span>
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    31/12/2026
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <button
                  onClick={() => {
                    setShowUserMenu(false);
                    onOpenSettings();
                  }}
                  className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                >
                  <Sliders className="h-3.5 w-3.5 text-slate-400" />
                  <span>Tùy chỉnh tài khoản</span>
                </button>
                <button
                  onClick={() => {
                    setShowUserMenu(false);
                    alert("Legal Mind Pro: Tính năng tra cứu chuyên sâu & IRAC không giới hạn đang hoạt động.");
                  }}
                  className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                >
                  <Shield className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Quyền lợi gói Pro</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom row: Settings + Theme toggle */}
        <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-800 flex items-center justify-between px-1 text-slate-500 dark:text-slate-400">
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-2 text-xs font-medium hover:text-slate-900 dark:hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Settings className="h-4 w-4" />
            <span>Cài đặt</span>
          </button>

          <button
            onClick={onToggleTheme}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            title={theme === "light" ? "Chuyển sang giao diện tối" : "Chuyển sang giao diện sáng"}
          >
            {theme === "light" ? (
              <Sun className="h-4.5 w-4.5 text-slate-600" />
            ) : (
              <Moon className="h-4.5 w-4.5 text-amber-400" />
            )}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-300 ease-in-out ${
          isCollapsed ? "w-0 overflow-hidden border-none" : "w-64 xl:w-72"
        }`}
      >
        <div className="w-64 xl:w-72 h-screen sticky top-0">
          {sidebarContent}
        </div>
      </aside>

      {/* Mobile Drawer Backdrop */}
      {isOpenMobile && (
        <div
          onClick={onCloseMobile}
          className="lg:hidden fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-xs transition-opacity animate-in fade-in"
        />
      )}

      {/* Mobile Drawer */}
      <div
        className={`lg:hidden fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] transform transition-transform duration-300 ease-in-out ${
          isOpenMobile ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {sidebarContent}
      </div>
    </>
  );
};

