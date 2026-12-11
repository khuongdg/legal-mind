import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  Send,
  Scale,
  Sparkles,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Bot,
  User,
  Shield,
  Paperclip,
  Mic,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  Plus,
  Briefcase,
  FileText,
  Building2,
  Check,
  RefreshCw,
  Maximize2,
  Minimize2,
  // Square, // Restore with the stop button when cancellation is fully implemented.
} from "lucide-react";
import type { Citation, ScenarioAnalysisResult } from "@legal-mind/legal-schemas";
import { CitationDrawer } from "./CitationDrawer";
import { ScenarioAnalysisCard } from "./ScenarioAnalysisCard";
import { FormattedMessage } from "./FormattedMessage";
import { fetchChatSessionDetail, persistExchangeLocally } from "../lib/chatHistory";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  reasoningSteps?: string[];
  scenarioResult?: ScenarioAnalysisResult;
}

interface LegalChatViewProps {
  showReasoning?: boolean;
  sessionId?: string | null;
  onSessionChange?: (sessionId: string) => void;
  onHistoryUpdated?: () => void;
  initialPrompt?: string;
  onClearInitialPrompt?: () => void;
  resetChatTrigger?: number;
}

const SCOPES = [
  "Pháp luật Việt Nam",
  "Luật Lao động & Việc làm",
  "Luật Doanh nghiệp & Đầu tư",
  "Luật Dân sự & Hợp đồng",
  "Luật Thương mại & Thuế",
  "Luật Đất đai",
  "Hình sự & Tố tụng hình sự",
];

export const LegalChatView: React.FC<LegalChatViewProps> = ({
  showReasoning = true,
  sessionId = null,
  onSessionChange,
  onHistoryUpdated,
  initialPrompt,
  onClearInitialPrompt,
  resetChatTrigger = 0,
}) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  // const [wasStopped, setWasStopped] = useState(false); // Stop-button feedback, reserved for later.
  const [isLoadingSession, setIsLoadingSession] = useState(false);
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const [selectedScope, setSelectedScope] = useState("Pháp luật Việt Nam");
  const [showScopeDropdown, setShowScopeDropdown] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isInputExpanded, setIsInputExpanded] = useState(false);
  const [isTallInput, setIsTallInput] = useState(false);
  const [expandedUserMsgs, setExpandedUserMsgs] = useState<Record<string, boolean>>({});
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatTextareaRef = useRef<HTMLTextAreaElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const prevPillTopRef = useRef<number | null>(null);
  const activeSessionIdRef = useRef<string | null>(sessionId);
  const justCreatedSessionIdRef = useRef<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const viewVersionRef = useRef(0);
  const mountedRef = useRef(true);

  // Stop-button cancellation is reserved for a future implementation.
  // const stopRequest = () => { ... };
  const detachPendingRequest = () => {
    viewVersionRef.current += 1;
    requestRef.current = null;
    requestIdRef.current = null;
    setIsLoading(false);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; viewVersionRef.current += 1; };
  }, []);

  useEffect(() => {
    const el = chatTextareaRef.current;
    if (!el) return;
    if (!input) {
      setIsInputExpanded(false);
      setIsTallInput(false);
    }
    const maxHeight = isInputExpanded ? 380 : messages.length === 0 ? 220 : 190;
    el.style.height = "auto";
    const scrollH = el.scrollHeight;
    const next = Math.min(scrollH, maxHeight);
    el.style.height = `${next}px`;
    el.style.overflowY = scrollH > maxHeight ? "auto" : "hidden";
    setIsTallInput(input.includes("\n") || input.length > 58 || scrollH > 48);
  }, [input, messages.length, isInputExpanded]);

  // Sync sessionId changes and load saved conversation
  useEffect(() => {
    if (activeSessionIdRef.current !== (sessionId ?? null) && justCreatedSessionIdRef.current !== sessionId) {
      detachPendingRequest();
    }
    activeSessionIdRef.current = sessionId ?? null;
    // setWasStopped(false);

    if (!sessionId) {
      setIsLoadingSession(false);
      return;
    }

    if (justCreatedSessionIdRef.current === sessionId) {
      setIsLoadingSession(false);
      justCreatedSessionIdRef.current = null;
      return;
    }

    let cancelled = false;
    setIsLoadingSession(true);

    fetchChatSessionDetail(sessionId)
      .then((detail) => {
        if (cancelled) return;
        if (detail) {
          setMessages(
            detail.messages.map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              citations: m.citations,
              reasoningSteps: m.reasoningSteps,
              scenarioResult: m.scenarioResult,
            }))
          );
          if (detail.scope) {
            setSelectedScope(detail.scope);
          }
        } else {
          setMessages([]);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // If resetChatTrigger changes, reset messages back to empty (welcome view)
  useEffect(() => {
    if (resetChatTrigger > 0) {
      detachPendingRequest();
      setIsLoadingSession(false);
      activeSessionIdRef.current = null;
      justCreatedSessionIdRef.current = null;
      setMessages([]);
      // setWasStopped(false);
      setInput("");
    }
  }, [resetChatTrigger]);

  // Handle external initial prompt if passed
  useEffect(() => {
    if (initialPrompt) {
      handleSend(initialPrompt, true);
      if (onClearInitialPrompt) onClearInitialPrompt();
    }
  }, [initialPrompt]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const hasMessages = messages.length > 0;

  useLayoutEffect(() => {
    const el = pillRef.current;
    if (!hasMessages || prevPillTopRef.current === null || !el) return;

    const nextTop = el.getBoundingClientRect().top;
    const delta = prevPillTopRef.current - nextTop;
    prevPillTopRef.current = null;

    if (Math.abs(delta) <= 4) return;

    el.style.transition = "none";
    el.style.transform = `translateY(${delta}px)`;
    el.getBoundingClientRect(); // force reflow before animating down
    el.style.transition = "transform 500ms cubic-bezier(0.22, 1, 0.36, 1)";
    el.style.transform = "translateY(0)";

    const timer = window.setTimeout(() => {
      if (pillRef.current) {
        pillRef.current.style.transition = "";
        pillRef.current.style.transform = "";
      }
    }, 520);
    return () => window.clearTimeout(timer);
  }, [hasMessages]);

  const toggleReasoning = (msgId: string) => {
    setExpandedReasoning((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const handleSend = async (questionText?: string, startFresh = false) => {
    const textToSend = (questionText ?? input).trim();
    if (!textToSend || requestRef.current) return;
    const controller = new AbortController();
    const viewVersion = viewVersionRef.current;
    const requestSessionId = startFresh ? null : activeSessionIdRef.current;
    const isCurrentView = () => mountedRef.current && viewVersionRef.current === viewVersion;
    requestRef.current = controller;
    const requestId = crypto.randomUUID();
    requestIdRef.current = requestId;
    // setWasStopped(false);

    if (messages.length === 0 && pillRef.current) {
      prevPillTopRef.current = pillRef.current.getBoundingClientRect().top;
    }

    const userMsg: Message = {
      id: Date.now().toString(),
      role: "user",
      content: textToSend,
    };

    setMessages((prev) => startFresh ? [userMsg] : [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          sessionId: requestSessionId ?? undefined,
          messages: [...(startFresh ? [] : messages), userMsg].map((m) => ({ role: m.role, content: m.content })),
          scope: selectedScope,
        }),
      });

      if (!res.ok) {
        const errorText = await res.text().catch(() => "");
        console.error("API error status:", res.status, errorText);
        throw new Error(`API error ${res.status}: ${errorText || "Máy chủ không phản hồi"}`);
      }
      const data = await res.json();
      if (controller.signal.aborted) return;

      const assistantMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: data.replyText,
        citations: data.citations || [],
        reasoningSteps: data.reasoningSteps || [],
        scenarioResult: data.scenarioResult,
      };

      if (isCurrentView()) setMessages((prev) => [...prev, assistantMsg]);

      const resolvedId = persistExchangeLocally({
        previousSessionId: requestSessionId,
        resolvedSessionId: data.sessionId,
        sessionTitle: data.sessionTitle,
        category: data.category,
        scope: selectedScope,
        userMessage: { id: userMsg.id, content: userMsg.content },
        assistantMessage: {
          id: assistantMsg.id,
          content: assistantMsg.content,
          citations: assistantMsg.citations,
          reasoningSteps: assistantMsg.reasoningSteps,
          scenarioResult: assistantMsg.scenarioResult,
        },
      });

      if (isCurrentView() && resolvedId !== activeSessionIdRef.current) {
        activeSessionIdRef.current = resolvedId;
        justCreatedSessionIdRef.current = resolvedId;
        onSessionChange?.(resolvedId);
      }
      onHistoryUpdated?.();
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      console.error("Lỗi khi kết nối API Chat:", err);
      const errorMessage = err instanceof Error ? err.message : String(err);

      const assistantMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: `⚠️ **Không thể kết nối đến máy chủ AI hoặc Cơ sở dữ liệu pháp luật.**\n\n- **Nguyên nhân kỹ thuật**: \`${errorMessage}\`\n- **Hướng dẫn kiểm tra và khắc phục**:\n  1. Khởi động PostgreSQL Docker container: \`docker compose up -d\`\n  2. Chạy Backend API: \`pnpm dev:api\` (hoặc kiểm tra log backend trên port 3001)\n  3. Nếu chưa nạp dữ liệu Bộ luật Dân sự, hãy chạy: \`pnpm rag:ingest\``,
        citations: [],
        reasoningSteps: ["Lỗi kết nối API /api/chat; đã ghi nhận lỗi để người dùng kiểm tra dịch vụ."],
      };

      if (isCurrentView()) setMessages((prev) => [...prev, assistantMsg]);

      const resolvedId = persistExchangeLocally({
        previousSessionId: requestSessionId,
        scope: selectedScope,
        userMessage: { id: userMsg.id, content: userMsg.content },
        assistantMessage: {
          id: assistantMsg.id,
          content: assistantMsg.content,
          citations: assistantMsg.citations,
          reasoningSteps: assistantMsg.reasoningSteps,
        },
      });
      if (isCurrentView() && resolvedId !== activeSessionIdRef.current) {
        activeSessionIdRef.current = resolvedId;
        justCreatedSessionIdRef.current = resolvedId;
        onSessionChange?.(resolvedId);
      }
      onHistoryUpdated?.();
    } finally {
      if (isCurrentView() && requestRef.current === controller) {
        requestRef.current = null;
        requestIdRef.current = null;
        setIsLoading(false);
      }
    }
  };

  const handleVoiceRecordToggle = () => {
    if (isRecording) {
      setIsRecording(false);
    } else {
      setIsRecording(true);
      // Simulate speech recognition
      setTimeout(() => {
        setIsRecording(false);
        setInput("Nghỉ việc cần báo trước bao nhiêu ngày theo luật mới?");
      }, 2500);
    }
  };

  const isExpandedLayout = isTallInput || isInputExpanded;

  const renderChatPill = () => (
    <div
      ref={pillRef}
      className={`pointer-events-auto w-full rounded-[28px] border border-[#d7e2dd] dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-[0_8px_30px_rgba(15,23,42,0.08)] dark:shadow-[0_8px_30px_rgba(0,0,0,0.45)] hover:border-slate-300 dark:hover:border-slate-700 focus-within:border-[#69938b] dark:focus-within:border-slate-600 transition-colors ${
        isExpandedLayout ? "px-3 sm:px-3.5 pt-2.5 pb-2" : "px-3 pt-2 pb-1.5 sm:px-2.5 sm:py-2"
      }`}
    >
      <div
        className={`flex flex-wrap ${
          isExpandedLayout ? "items-end gap-x-1.5 gap-y-2" : "items-center gap-x-1 gap-y-1 sm:gap-1.5"
        }`}
      >
        <button
          type="button"
          onClick={() => alert("Hỗ trợ đính kèm file hợp đồng, đơn từ (.pdf, .docx, .txt)")}
          className={`${isExpandedLayout ? "order-2" : "order-2 sm:order-1"} flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors`}
          title="Đính kèm văn bản"
        >
          <Plus className="h-5 w-5" />
        </button>

        <div
          className={
            isExpandedLayout
              ? "order-1 basis-full w-full flex items-start gap-2 px-1 pt-0.5"
              : "order-1 basis-full w-full flex items-center sm:order-2 sm:basis-auto sm:w-auto sm:flex-1 min-w-0"
          }
        >
          <textarea
            ref={chatTextareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Nhập câu hỏi pháp lý..."
            rows={1}
            className={`block w-full min-w-0 min-h-[36px] resize-none bg-transparent px-1 sm:px-1.5 py-[6.5px] text-sm leading-[23px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none ${
              isExpandedLayout ? "pr-1" : ""
            }`}
          />
          {isExpandedLayout && (
            <button
              type="button"
              onClick={() => setIsInputExpanded((prev) => !prev)}
              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={isInputExpanded ? "Thu gọn ô nhập" : "Mở rộng ô nhập"}
            >
              {isInputExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>

        <div className={`order-3 flex items-center gap-0.5 sm:gap-1 shrink-0 ${isExpandedLayout ? "ml-auto" : "ml-auto sm:ml-0"}`}>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowScopeDropdown(!showScopeDropdown)}
              className="flex items-center gap-1 h-9 px-2 sm:px-2.5 rounded-full text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <span className="truncate max-w-[160px] sm:max-w-[155px]">{selectedScope}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            </button>

            {showScopeDropdown && (
              <div className="absolute right-0 bottom-full mb-2 w-56 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-1.5 shadow-xl z-50 text-xs">
                <div className="px-3 py-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                  Phạm vi pháp luật áp dụng
                </div>
                {SCOPES.map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => {
                      setSelectedScope(sc);
                      setShowScopeDropdown(false);
                    }}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700 ${
                      selectedScope === sc
                        ? "font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-700/60"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    <span>{sc}</span>
                    {selectedScope === sc && <Check className="h-3.5 w-3.5 text-slate-900 dark:text-white" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Stop button reserved until cancellation is fully implemented.
          {isLoading ? (
            <button
              type="button"
              onClick={stopRequest}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#173c46] text-white hover:bg-[#245762] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a77b3b]"
              title="Dừng tạo câu trả lời"
              aria-label="Dừng tạo câu trả lời"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : null} */}
          {input.trim() ? (
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={isLoading}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#245762] hover:bg-[#e8f1ef] dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#69938b]"
              title="Gửi câu hỏi"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6">
                <defs><linearGradient id="send-gradient" x1="0" y1="1" x2="1" y2="0"><stop stopColor="#235b62" /><stop offset="1" stopColor="#73a99a" /></linearGradient></defs>
                <path fill="url(#send-gradient)" d="M21.5 3.3c.35-.73-.4-1.48-1.13-1.13L2.9 10.4c-.86.4-.76 1.66.15 1.92l6.65 1.9 1.9 6.65c.26.91 1.52 1.01 1.92.15L21.5 3.3ZM10.8 13.2l6.05-6.05-4.7 7.4-.82 2.7-.9-3.15-3.15-.9 2.7-.82.82.82Z" />
              </svg>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleVoiceRecordToggle}
              disabled={isLoading}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                isRecording
                  ? "text-rose-500 bg-rose-50 dark:bg-rose-950/40 animate-pulse"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
              title={isRecording ? "Đang lắng nghe..." : "Nhập câu hỏi bằng giọng nói"}
            >
              <Mic className="h-4.5 w-4.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative flex flex-col h-full w-full overflow-hidden bg-[#fbfaf7] dark:bg-slate-950">
      {isLoadingSession ? (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
            <RefreshCw className="h-4 w-4 animate-spin text-slate-500" />
            <span>Đang tải nội dung phiên hội thoại...</span>
          </div>
        </div>
      ) : !hasMessages ? (
        /* WELCOME VIEW: normal scrollable flex flow so nothing ever overlaps on mobile/small viewports */
        <div className="flex-1 overflow-y-auto px-4 py-5 sm:py-8 flex flex-col justify-between items-center max-w-4xl mx-auto w-full">
          <div className="w-full max-w-3xl flex-1 flex flex-col items-center justify-center my-auto py-3 gap-4 sm:gap-7">
            {/* Hero */}
            <div className="flex flex-col items-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f1ef] dark:bg-slate-900 border border-[#d4e3dc] dark:border-slate-800 text-[#245762] dark:text-slate-300 shadow-2xs mb-3 sm:mb-5">
                <Sparkles className="h-6 w-6" />
              </div>
              <h1 className="text-xl sm:text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white text-center">
                Chào mừng bạn đến với Legal Mind
              </h1>
            </div>

            {/* Centered Chat Pill */}
            {renderChatPill()}

            {/* Prompt suggestions */}
            <div className="w-full">
              <div className="text-xs text-slate-400 dark:text-slate-500 font-normal mb-3 text-left">
                Bạn có thể bắt đầu với
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 w-full">
                {/* Card 1: Lao động */}
                <button
                  type="button"
                  onClick={() => handleSend("Nghỉ việc cần báo trước bao nhiêu ngày?")}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-[#f5f4ee] dark:bg-slate-900/60 p-4 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700 transition-all cursor-pointer group flex flex-col justify-between gap-2 sm:gap-0 min-h-0 sm:min-h-[96px] sm:h-28"
                >
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
                    <Briefcase className="h-3.5 w-3.5" />
                    <span>Lao động</span>
                  </div>
                  <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200 leading-snug line-clamp-2">
                    Nghỉ việc cần báo trước bao nhiêu ngày?
                  </div>
                  <div className="hidden sm:flex justify-end w-full">
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-white transition-colors" />
                  </div>
                </button>

                {/* Card 2: Hợp đồng */}
                <button
                  type="button"
                  onClick={() => handleSend("Cần lưu ý gì khi ký hợp đồng thuê nhà?")}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-[#f5f4ee] dark:bg-slate-900/60 p-4 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700 transition-all cursor-pointer group flex flex-col justify-between gap-2 sm:gap-0 min-h-0 sm:min-h-[96px] sm:h-28"
                >
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
                    <FileText className="h-3.5 w-3.5" />
                    <span>Hợp đồng</span>
                  </div>
                  <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200 leading-snug line-clamp-2">
                    Cần lưu ý gì khi ký hợp đồng thuê nhà?
                  </div>
                  <div className="hidden sm:flex justify-end w-full">
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-white transition-colors" />
                  </div>
                </button>

                {/* Card 3: Doanh nghiệp */}
                <button
                  type="button"
                  onClick={() => handleSend("Thành lập công ty TNHH cần những giấy tờ gì?")}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-[#f5f4ee] dark:bg-slate-900/60 p-4 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700 transition-all cursor-pointer group flex flex-col justify-between gap-2 sm:gap-0 min-h-0 sm:min-h-[96px] sm:h-28"
                >
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
                    <Building2 className="h-3.5 w-3.5" />
                    <span>Doanh nghiệp</span>
                  </div>
                  <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200 leading-snug line-clamp-2">
                    Thành lập công ty TNHH cần những giấy tờ gì?
                  </div>
                  <div className="hidden sm:flex justify-end w-full">
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-white transition-colors" />
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* Bottom Disclaimer */}
          <div className="mt-6 flex max-w-full items-center justify-center gap-1 text-[clamp(7px,1.8vw,11px)] text-slate-400 dark:text-slate-500 whitespace-nowrap">
            <Shield className="h-3.5 w-3.5 shrink-0" />
            <span>Legal Mind hỗ trợ tra cứu thông tin, không thay thế ý kiến tư vấn pháp lý chuyên nghiệp.</span>
          </div>
        </div>
      ) : (
        /* ACTIVE CONVERSATION VIEW */
        <>
          <div
            ref={messagesContainerRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              setShowScrollToBottom(distanceFromBottom > 120);
            }}
            className="chat-scrollbar-hidden flex-1 overflow-y-auto px-4 sm:px-6 pt-4 sm:pt-6 pb-5 space-y-5 sm:space-y-6 max-w-4xl mx-auto w-full animate-in fade-in duration-300"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex items-start gap-3.5 ${
                  m.role === "user" ? "flex-row-reverse" : "flex-row"
                }`}
              >
                {/* Avatar */}
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-bold text-xs ${
                    m.role === "user"
                      ? "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                      : "bg-[#173c46] dark:bg-white text-white dark:text-slate-950 shadow-2xs"
                  }`}
                >
                  {m.role === "user" ? (
                    <User className="h-4 w-4" />
                  ) : (
                    <Scale className="h-4 w-4" />
                  )}
                </div>

                {/* Content Bubble */}
                <div
                  className={`max-w-[85%] rounded-2xl text-sm leading-relaxed ${
                    m.role === "user"
                      ? "px-4 py-2.5 sm:px-5 bg-[#e8f1ef] dark:bg-slate-800 text-[#173c46] dark:text-slate-100 font-medium ml-auto"
                      : "px-4 py-2.5 sm:px-5 bg-white dark:bg-slate-900/90 border border-[#e7e3da] dark:border-slate-800 text-slate-800 dark:text-slate-200 shadow-2xs"
                  }`}
                >
                  {/* Reasoning steps collapsible */}
                  {showReasoning && m.reasoningSteps && m.reasoningSteps.length > 0 && (
                    <div className="mb-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                      <button
                        onClick={() => toggleReasoning(m.id)}
                        className="flex w-full items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900"
                      >
                        <span className="flex items-center gap-1.5">
                          <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                          Tiến trình lập luận & đối chiếu luật ({m.reasoningSteps.length} bước)
                        </span>
                        {expandedReasoning[m.id] ? (
                          <ChevronUp className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        )}
                      </button>
                      {expandedReasoning[m.id] && (
                        <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-2 font-mono">
                          {m.reasoningSteps.map((step, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="text-amber-500 font-bold">▸</span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* Scenario Analysis Card if present */}
                  {m.scenarioResult ? (
                    <ScenarioAnalysisCard
                      result={m.scenarioResult}
                      citations={m.citations}
                      onSelectCitation={setActiveCitation}
                    />
                  ) : m.role === "user" ? (
                    (() => {
                      const isLong = m.content.length > 260 || m.content.split("\n").length > 4;
                      const isExpanded = Boolean(expandedUserMsgs[m.id]);
                      return (
                        <div>
                          <div className={!isExpanded && isLong ? "line-clamp-4" : ""}>
                            <FormattedMessage content={m.content} />
                          </div>
                          {isLong && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedUserMsgs((prev) => ({
                                  ...prev,
                                  [m.id]: !prev[m.id],
                                }))
                              }
                              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
                            >
                              {isExpanded ? (
                                <>
                                  <span>Thu gọn</span>
                                  <ChevronUp className="h-3.5 w-3.5" />
                                </>
                              ) : (
                                <>
                                  <span>Xem thêm</span>
                                  <ChevronDown className="h-3.5 w-3.5" />
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <FormattedMessage content={m.content} />
                  )}

                  {/* Citation Badges */}
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        aria-expanded={Boolean(expandedCitations[m.id])}
                        onClick={() => setExpandedCitations((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                        className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                      >
                        <span className="flex items-center gap-1.5">
                          <BookOpen className="h-3.5 w-3.5 text-slate-700 dark:text-slate-300" />
                          Căn cứ pháp lý trích dẫn ({m.citations.length})
                        </span>
                        {expandedCitations[m.id] ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
                      </button>
                      {expandedCitations[m.id] && <div className="mt-2 flex flex-wrap gap-2">
                        {m.citations.map((c) => (
                          <button
                            key={c.id}
                            onClick={() => setActiveCitation(c)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-slate-400 hover:text-slate-900 dark:hover:text-white transition-all shadow-2xs"
                          >
                            <Scale className="h-3 w-3 text-slate-500" />
                            <span>
                              {c.documentTitle} (Điều {c.articleNumber}{c.clauseNumber ? `, Khoản ${c.clauseNumber}` : ""})
                            </span>
                            {c.amendedBy && (
                              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                                Sửa đổi
                              </span>
                            )}
                          </button>
                        ))}
                      </div>}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {isLoading && (
              <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 animate-pulse bg-slate-50 dark:bg-slate-900 p-3 rounded-xl max-w-md">
                <Bot className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                <span>Legal Mind đang đối chiếu dữ liệu quy phạm pháp luật...</span>
              </div>
            )}
            {/* {wasStopped && !isLoading && (
              <div role="status" className="pl-11 text-xs text-slate-500 dark:text-slate-400">Đã dừng tạo câu trả lời.</div>
            )} */}
            <div ref={messagesEndRef} />
          </div>

          {/* Floating Gemini-style Bottom Input Bar */}
          <div className="pointer-events-none relative z-20 shrink-0 px-3 sm:px-4 bg-[#fbfaf7] dark:bg-slate-950 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="max-w-3xl mx-auto flex flex-col items-center">
              {showScrollToBottom && (
                <button
                  type="button"
                  onClick={() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })}
                  className="pointer-events-auto mb-3 flex h-9 w-9 items-center justify-center rounded-full border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 shadow-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-all active:scale-95"
                  title="Cuộn xuống cuối"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
              )}

              {renderChatPill()}

              <div className="pointer-events-auto mt-1.5 max-w-full whitespace-nowrap text-[clamp(7px,1.8vw,10px)] text-slate-400 dark:text-slate-500 flex items-center justify-center gap-1">
                <Shield className="h-3 w-3" />
                <span>Legal Mind hỗ trợ tra cứu thông tin, không thay thế ý kiến tư vấn pháp lý chuyên nghiệp.</span>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Citation Drawer Modal */}
      <CitationDrawer
        citation={activeCitation}
        onClose={() => setActiveCitation(null)}
      />
    </div>
  );
};
