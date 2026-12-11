import React, { useState, useEffect, useCallback } from "react";
import type { ChatSessionSummary } from "@legal-mind/legal-schemas";
import { Sidebar, type NavTab } from "./components/Sidebar";
import { Header } from "./components/Header";
import { LegalChatView } from "./components/LegalChatView";
import { ContractReviewView } from "./components/ContractReviewView";
import { LegalDraftingView } from "./components/LegalDraftingView";
import { LookupHistoryView } from "./components/LookupHistoryView";
import { AdminLawIngestView } from "./components/AdminLawIngestView";
import { SearchModal } from "./components/SearchModal";
import { SettingsModal } from "./components/SettingsModal";
import {
  clearChatHistory,
  fetchChatSessions,
  getLocalChatSessions,
  removeChatSession,
  renameChatSession,
  togglePinChatSession,
} from "./lib/chatHistory";

const TAB_PATHS: Record<NavTab, string> = {
  chat: "/",
  contract: "/contract",
  drafting: "/drafting",
  history: "/history",
  admin: "/admin",
};

function getTabFromPath(pathname: string): NavTab {
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/contract")) return "contract";
  if (pathname.startsWith("/drafting")) return "drafting";
  if (pathname.startsWith("/history")) return "history";
  return "chat";
}

export function App() {
  const [activeTab, setActiveTabState] = useState<NavTab>(() =>
    getTabFromPath(window.location.pathname)
  );

  const setActiveTab = useCallback((tab: NavTab) => {
    setActiveTabState(tab);
    const nextPath = TAB_PATHS[tab];
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, "", nextPath);
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setActiveTabState(getTabFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("legal_mind_theme");
    return (saved as "light" | "dark") || "light";
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [showReasoning, setShowReasoning] = useState(() => localStorage.getItem("legal_mind_show_reasoning") !== "false");

  useEffect(() => {
    localStorage.setItem("legal_mind_show_reasoning", String(showReasoning));
  }, [showReasoning]);

  const [resetChatTrigger, setResetChatTrigger] = useState(0);
  const [chatInitialPrompt, setChatInitialPrompt] = useState<string | undefined>(undefined);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>(() => getLocalChatSessions());
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);

  const refreshSessions = useCallback(async () => {
    setIsLoadingSessions(true);
    try {
      const list = await fetchChatSessions();
      setSessions(list);
    } finally {
      setIsLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    refreshSessions();
  }, [refreshSessions]);

  // Sync theme with document element
  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    localStorage.setItem("legal_mind_theme", theme);
  }, [theme]);

  // Handle hotkey (Ctrl+K or Cmd+K) to open search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  const handleNewChat = () => {
    setActiveTab("chat");
    setActiveSessionId(null);
    setChatInitialPrompt(undefined);
    setResetChatTrigger((prev) => prev + 1);
  };

  const handleSelectSession = (sessionId: string) => {
    setActiveTab("chat");
    setChatInitialPrompt(undefined);
    setActiveSessionId(sessionId);
  };

  const handleSelectSearchQuery = (query: string) => {
    setActiveTab("chat");
    setActiveSessionId(null);
    setResetChatTrigger((prev) => prev + 1);
    setChatInitialPrompt(query);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await removeChatSession(sessionId);
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setResetChatTrigger((prev) => prev + 1);
    }
    await refreshSessions();
  };

  const handleTogglePinSession = async (sessionId: string, isPinned: boolean) => {
    await togglePinChatSession(sessionId, isPinned);
    await refreshSessions();
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    await renameChatSession(sessionId, title);
    await refreshSessions();
  };

  const handleClearAllSessions = async () => {
    await clearChatHistory();
    setActiveSessionId(null);
    setResetChatTrigger((prev) => prev + 1);
    await refreshSessions();
  };

  return (
    <div className="flex h-[100dvh] w-screen overflow-hidden bg-white text-slate-800 dark:bg-slate-950 dark:text-slate-100 font-sans selection:bg-blue-200 selection:text-slate-900 dark:selection:bg-blue-400 dark:selection:text-slate-950">
      {/* Sidebar (Desktop + Mobile drawer) */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewChat={handleNewChat}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onDeleteSession={handleDeleteSession}
        onClearHistory={handleClearAllSessions}
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
        {/* Top Header */}
        <Header
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebarCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
          onOpenSearch={() => setIsSearchOpen(true)}
        />

        {/* View Router */}
        <main className="flex-1 overflow-y-auto relative bg-white dark:bg-slate-950 flex flex-col">
          {activeTab === "chat" && (
            <LegalChatView
              showReasoning={showReasoning}
              sessionId={activeSessionId}
              onSessionChange={setActiveSessionId}
              onHistoryUpdated={refreshSessions}
              initialPrompt={chatInitialPrompt}
              onClearInitialPrompt={() => setChatInitialPrompt(undefined)}
              resetChatTrigger={resetChatTrigger}
            />
          )}

          {activeTab === "contract" && <ContractReviewView />}

          {activeTab === "drafting" && <LegalDraftingView />}

          {activeTab === "history" && (
            <LookupHistoryView
              sessions={sessions}
              isLoading={isLoadingSessions}
              onSelectSession={handleSelectSession}
              onStartNewChat={handleNewChat}
              onDeleteSession={handleDeleteSession}
              onTogglePin={handleTogglePinSession}
              onRenameSession={handleRenameSession}
              onClearAll={handleClearAllSessions}
              onRefresh={refreshSessions}
            />
          )}

          {activeTab === "admin" && <AdminLawIngestView />}
        </main>
      </div>

      {/* Search Modal (Ctrl+K) */}
      <SearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectQuery={handleSelectSearchQuery}
        sessions={sessions}
        onSelectSession={handleSelectSession}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        showReasoning={showReasoning}
        onShowReasoningChange={setShowReasoning}
        onClose={() => setIsSettingsOpen(false)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />
    </div>
  );
}

export default App;
