import { Elysia, t } from "elysia";
import { LegalChatService } from "./service";
import {
  appendChatExchange,
  clearAllChatSessions,
  createChatSession,
  deleteChatSession,
  getChatSessionById,
  listChatSessions,
  updateChatSession,
} from "./history";

const chatService = new LegalChatService();
// Short-lived cancellation markers also handle cancellation arriving before the chat request.
const cancelledRequests = new Map<string, number>();
const isCancelled = (id?: string) => Boolean(id && cancelledRequests.has(id));

export const chatModule = new Elysia({ prefix: "/api/chat" })
  .post(
    "/",
    async ({ body, set }) => {
      if (isCancelled(body.requestId)) { set.status = 499; return { error: "Đã dừng yêu cầu" }; }
      const lastUserMessage = body.messages
        .filter((m) => m.role === "user")
        .pop()?.content || "";

      const result = await chatService.processLegalChat({
        message: lastUserMessage,
        messages: body.messages,
        scope: body.scope,
      });

      if (isCancelled(body.requestId)) { set.status = 499; return { error: "Đã dừng yêu cầu" }; }

      // Local sessions remain local so their earlier messages are never replaced by a partial server session.
      if (lastUserMessage.trim() && !body.sessionId?.startsWith("local-")) {
        try {
          const persisted = await appendChatExchange({
            sessionId: body.sessionId,
            isCancelled: () => isCancelled(body.requestId),
            scope: body.scope,
            userMessage: lastUserMessage,
            assistantReply: {
              replyText: result.replyText,
              citations: result.citations,
              reasoningSteps: result.reasoningSteps,
              scenarioResult: result.scenarioResult,
            },
          });

          return {
            ...result,
            sessionId: persisted.sessionId,
            sessionTitle: persisted.sessionTitle,
            category: persisted.category,
          };
        } catch (err) {
          if (isCancelled(body.requestId)) { set.status = 499; return { error: "Đã dừng yêu cầu" }; }
          console.warn("⚠️ Could not persist chat history to DB:", err instanceof Error ? err.message : err);
        }
      }

      return result;
    },
    {
      body: t.Object({
        requestId: t.Optional(t.String()),
        sessionId: t.Optional(t.String()),
        messages: t.Array(
          t.Object({
            role: t.String(),
            content: t.String(),
          })
        ),
        scope: t.Optional(t.String()),
      }),
    }
  )
  .post("/requests/:id/cancel", ({ params }) => {
    cancelledRequests.set(params.id, Date.now());
    setTimeout(() => cancelledRequests.delete(params.id), 10 * 60 * 1000).unref?.();
    return { ok: true };
  })
  .get(
    "/sessions",
    async ({ query, set }) => {
      try {
        return await listChatSessions({
          q: query.q,
          category: query.category,
          pinnedOnly: query.pinned === "true",
          limit: query.limit ? Number(query.limit) : 50,
          offset: query.offset ? Number(query.offset) : 0,
        });
      } catch (err) {
        set.status = 500;
        return {
          sessions: [],
          total: 0,
          categories: [],
          error: err instanceof Error ? err.message : "Không thể tải lịch sử chat",
        };
      }
    },
    {
      query: t.Object({
        q: t.Optional(t.String()),
        category: t.Optional(t.String()),
        pinned: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
    }
  )
  .post(
    "/sessions",
    async ({ body, set }) => {
      try {
        const session = await createChatSession({
          title: body?.title,
          scope: body?.scope,
          category: body?.category,
        });
        return { ok: true, session };
      } catch (err) {
        set.status = 500;
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Không thể tạo phiên chat mới",
        };
      }
    },
    {
      body: t.Optional(
        t.Object({
          title: t.Optional(t.String()),
          scope: t.Optional(t.String()),
          category: t.Optional(t.String()),
        })
      ),
    }
  )
  .get("/sessions/:id", async ({ params, set }) => {
    try {
      const session = await getChatSessionById(params.id);
      if (!session) {
        set.status = 404;
        return { ok: false, error: "Không tìm thấy phiên tra cứu." };
      }
      return { ok: true, session };
    } catch (err) {
      set.status = 500;
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Không thể tải chi tiết phiên tra cứu",
      };
    }
  })
  .patch(
    "/sessions/:id",
    async ({ params, body, set }) => {
      try {
        const session = await updateChatSession(params.id, {
          title: body.title,
          isPinned: body.isPinned,
          category: body.category,
        });
        if (!session) {
          set.status = 404;
          return { ok: false, error: "Không tìm thấy phiên tra cứu." };
        }
        return { ok: true, session };
      } catch (err) {
        set.status = 500;
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Không thể cập nhật phiên tra cứu",
        };
      }
    },
    {
      body: t.Object({
        title: t.Optional(t.String()),
        isPinned: t.Optional(t.Boolean()),
        category: t.Optional(t.String()),
      }),
    }
  )
  .delete("/sessions/:id", async ({ params, set }) => {
    try {
      const deleted = await deleteChatSession(params.id);
      if (!deleted) {
        set.status = 404;
        return { ok: false, error: "Không tìm thấy phiên tra cứu." };
      }
      return { ok: true };
    } catch (err) {
      set.status = 500;
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Không thể xóa phiên tra cứu",
      };
    }
  })
  .delete("/sessions", async ({ set }) => {
    try {
      const deletedCount = await clearAllChatSessions();
      return { ok: true, deletedCount };
    } catch (err) {
      set.status = 500;
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Không thể xóa lịch sử tra cứu",
      };
    }
  });
