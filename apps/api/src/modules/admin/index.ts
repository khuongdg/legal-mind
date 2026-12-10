import { Elysia, t } from "elysia";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  REPOSITORY_ROOT,
  deleteLawFromDb,
  deleteManifestLaw,
  getAdminOverview,
  getIngestStatus,
  getLawTimelineDetail,
  getManifest,
  saveUploadedSources,
  slugifyLawId,
  startIngestJob,
  upsertManifestCollection,
  upsertManifestLaw,
  type ManifestLaw,
  type ManifestSource,
} from "./service";

export const adminModule = new Elysia({ prefix: "/api/admin" })
  .get(
    "/overview",
    async ({ query }) => {
      return await getAdminOverview({
        page: query.page ? Number(query.page) : 1,
        pageSize: query.pageSize ? Number(query.pageSize) : 10,
        q: query.q,
        filter: query.filter,
        collection: query.collection,
      });
    },
    {
      query: t.Object({
        page: t.Optional(t.String()),
        pageSize: t.Optional(t.String()),
        q: t.Optional(t.String()),
        filter: t.Optional(t.String()),
        collection: t.Optional(t.String()),
      }),
    }
  )
  .get("/ingest/status", () => {
    return getIngestStatus();
  })
  .get("/laws/:id/detail", async ({ params, set }) => {
    const detail = await getLawTimelineDetail(params.id);
    if (!detail) {
      set.status = 404;
      return { ok: false, error: "Văn bản chưa được nạp vào cơ sở dữ liệu." };
    }
    return { ok: true, ...detail };
  })
  .post(
    "/ingest",
    ({ body, set }) => {
      try {
        const job = startIngestJob(body?.lawId || undefined);
        return { ok: true, ingestJob: job };
      } catch (err) {
        set.status = 409;
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Không thể bắt đầu ingest",
          ingestJob: getIngestStatus(),
        };
      }
    },
    {
      body: t.Optional(
        t.Object({
          lawId: t.Optional(t.String()),
        })
      ),
    }
  )
  .post("/laws/upload", async ({ request, set }) => {
    try {
      const formData = await request.formData();

      const rawId = String(formData.get("id") || "").trim();
      const mode = String(formData.get("mode") || "").trim();
      const title = String(formData.get("title") || "").trim();
      const code = String(formData.get("code") || "").trim();
      const type = String(formData.get("type") || "LUAT").trim() as ManifestLaw["type"];
      const authority = String(
        formData.get("authority") || "QUOC_HOI"
      ).trim() as ManifestLaw["authority"];
      const issuedDate = String(formData.get("issuedDate") || "").trim();
      const effectiveDate = String(formData.get("effectiveDate") || "").trim();
      const status = String(formData.get("status") || "ACTIVE").trim() as ManifestLaw["status"];
      const officialUrl = String(formData.get("officialUrl") || "").trim();
      const rawAmends = String(formData.get("amends") || "").trim();
      let amends: ManifestLaw["amends"] | undefined;
      if (rawAmends.startsWith("[")) {
        try {
          const parsed = JSON.parse(rawAmends);
          if (Array.isArray(parsed) && parsed.length > 0) {
            amends = parsed;
          }
        } catch {
          set.status = 400;
          return { ok: false, error: "Định dạng danh sách amends không hợp lệ." };
        }
      } else if (rawAmends) {
        amends = rawAmends;
      }
      const autoIngest = String(formData.get("autoIngest") || "false") === "true";

      if (!title) {
        set.status = 400;
        return { ok: false, error: "Vui lòng nhập tên văn bản luật." };
      }
      if (!code) {
        set.status = 400;
        return { ok: false, error: "Vui lòng nhập số hiệu văn bản (ví dụ: 91/2015/QH13)." };
      }
      if (!issuedDate || !effectiveDate) {
        set.status = 400;
        return { ok: false, error: "Vui lòng chọn ngày ban hành và ngày có hiệu lực." };
      }

      const lawId = rawId || slugifyLawId(title) || `law-${Date.now()}`;
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(lawId)) {
        set.status = 400;
        return {
          ok: false,
          error:
            "Mã định danh (ID) chỉ được chứa chữ thường không dấu (a-z), số (0-9), dấu gạch ngang (-) và tối đa 64 ký tự.",
        };
      }

      if (mode === "create") {
        const existingManifest = getManifest();
        if (existingManifest.laws.some((l) => l.id === lawId)) {
          set.status = 400;
          return {
            ok: false,
            error: `Mã định danh (ID) "${lawId}" đã tồn tại. Vui lòng đổi mã khác.`,
          };
        }
      }

      // Parse collections
      const rawCollections = String(formData.get("collections") || "").trim();
      let collections: string[] = ["vn-law"];
      if (rawCollections) {
        try {
          const parsed = JSON.parse(rawCollections);
          if (Array.isArray(parsed) && parsed.length > 0) {
            collections = parsed.map((c) => String(c).trim()).filter(Boolean);
          }
        } catch {
          collections = rawCollections
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean);
        }
      }
      if (collections.length === 0) {
        collections = ["vn-law"];
      }

      // Existing sources (when editing and keeping some/all existing files)
      const rawExistingSources = String(formData.get("existingSources") || "").trim();
      let existingSources: ManifestSource[] = [];
      if (rawExistingSources) {
        try {
          const parsed = JSON.parse(rawExistingSources);
          if (Array.isArray(parsed)) {
            existingSources = parsed.filter((s) => s && typeof s.path === "string" && s.path.trim());
          }
        } catch {
          // ignore invalid JSON
        }
      }

      // Uploaded files
      const uploadedFiles = formData
        .getAll("files")
        .filter((entry): entry is File => entry instanceof File && entry.size > 0);

      let newSources: ManifestSource[] = [];
      if (uploadedFiles.length > 0) {
        newSources = await saveUploadedSources(lawId, uploadedFiles, existingSources.length + 1);
      }

      const combinedSources = [...existingSources, ...newSources];
      if (combinedSources.length === 0) {
        // Fallback: check if law already exists in manifest with sources
        const manifest = getManifest();
        const existingLaw = manifest.laws.find((l) => l.id === lawId);
        if (existingLaw?.sources?.some((s) => s.path?.trim())) {
          combinedSources.push(...existingLaw.sources);
        } else {
          combinedSources.push({ path: "" });
        }
      }

      const lawPayload: ManifestLaw = {
        id: lawId,
        title,
        code,
        type,
        authority,
        issuedDate,
        effectiveDate,
        status,
        collections,
        officialUrl,
        ...(amends ? { amends } : {}),
        sources: combinedSources,
      };

      const savedLaw = upsertManifestLaw(lawPayload);

      let ingestJob = getIngestStatus();
      if (autoIngest) {
        if (!combinedSources.some((s) => s.path?.trim())) {
          set.status = 400;
          return {
            ok: false,
            error: "Đã lưu cấu hình nhưng chưa có file nguồn (.docx/.pdf) để tự động ingest.",
            law: savedLaw,
          };
        }
        ingestJob = startIngestJob(savedLaw.id);
      }

      return {
        ok: true,
        law: savedLaw,
        ingestJob,
      };
    } catch (err) {
      set.status = 400;
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Không thể tải lên văn bản luật",
      };
    }
  })
  .get("/laws/:id/download", ({ params, query, set }) => {
    const manifest = getManifest();
    const law = manifest.laws.find((l) => l.id === params.id);
    if (!law) {
      set.status = 404;
      return { ok: false, error: "Không tìm thấy văn bản." };
    }

    const validSources = (law.sources || []).filter((s) => s.path && s.path.trim());
    if (validSources.length === 0) {
      set.status = 404;
      return { ok: false, error: "Văn bản này chưa có file nguồn." };
    }

    const index = query.index ? Number(query.index) : 0;
    const targetSource = validSources[index] || validSources[0];
    const absPath = path.resolve(REPOSITORY_ROOT, targetSource.path);
    const sourcesRoot = path.resolve(REPOSITORY_ROOT, "scripts", "data", "sources");
    if (!absPath.startsWith(sourcesRoot) || !existsSync(absPath)) {
      set.status = 404;
      return { ok: false, error: "Không tìm thấy file nguồn trên hệ thống." };
    }

    const fileName = path.basename(absPath);
    return new Response(Bun.file(absPath), {
      headers: {
        "Content-Disposition": `attachment; filename="${encodeURIComponent(fileName)}"`,
      },
    });
  })
  .delete("/laws/:id", async ({ params, query, set }) => {
    try {
      deleteManifestLaw(params.id);
      if (query.deleteFromDb === "true") {
        await deleteLawFromDb(params.id);
      }
      return { ok: true, deletedId: params.id };
    } catch (err) {
      set.status = 400;
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Không thể xóa văn bản",
      };
    }
  })
  .post(
    "/collections",
    ({ body, set }) => {
      try {
        const saved = upsertManifestCollection({
          id: body.id.trim(),
          name: body.name.trim(),
          description: body.description?.trim() || undefined,
        });
        return { ok: true, collection: saved };
      } catch (err) {
        set.status = 400;
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Không thể lưu bộ sưu tập",
        };
      }
    },
    {
      body: t.Object({
        id: t.String(),
        name: t.String(),
        description: t.Optional(t.String()),
      }),
    }
  );

