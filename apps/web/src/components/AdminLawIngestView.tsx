import React, { useState, useEffect, useCallback, useRef } from "react";
import { LawTimelineModal } from "./LawTimelineModal";
import {
  UploadCloud,
  Database,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Play,
  RefreshCw,
  Plus,
  Trash2,
  Edit3,
  FolderPlus,
  Search,
  Terminal,
  ChevronDown,
  ChevronUp,
  X,
  FileCheck,
  Loader2,
  GitBranch,
  Layers,
  Sparkles,
  Download,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

interface SourceDetail {
  path: string;
  part?: number;
  exists: boolean;
  sizeBytes: number;
}

interface DbInfo {
  chunkCount: number;
  latestChunkCount: number;
  articleCount?: number;
  clauseCount?: number;
  patchCount?: number;
  amendedTargets?: string[];
  status: string;
  updatedAt: string;
  sourceHash: string | null;
}

interface AmendsTarget {
  targetId: string;
  match?: string;
  article?: number;
}

interface AmendmentTargetDetail {
  targetId: string;
  targetTitle: string;
  modifiedCount: number;
  addedCount: number;
  abolishedCount: number;
  totalCount: number;
}

interface AmendedBySourceDetail {
  sourceId: string | null;
  sourceCode: string;
  sourceTitle: string;
  modifiedCount: number;
  addedCount: number;
  abolishedCount: number;
  totalCount: number;
}

interface PendingAmendmentDetail {
  targetId?: string;
  lawName: string;
  patchCount: number;
  reason: "NOT_IN_CONFIG" | "NOT_INGESTED";
}

interface AdminLaw {
  id: string;
  title: string;
  code: string;
  type: "BO_LUAT" | "LUAT" | "NGHI_DINH" | "THONG_TU" | "AN_LE";
  authority: "QUOC_HOI" | "CHINH_PHU" | "TOA_AN_TOI_CAO" | "BO_TU_PHAP";
  issuedDate: string;
  effectiveDate: string;
  status: "ACTIVE" | "EXPIRED" | "AMENDED";
  officialUrl: string;
  collections: string[];
  amends?: string | AmendsTarget[];
  sources: Array<{ path: string; part?: number }>;
  sourceDetails: SourceDetail[];
  hasValidSources: boolean;
  ingested: boolean;
  dbInfo: DbInfo | null;
  appliedTargets?: AmendmentTargetDetail[];
  amendedBySources?: AmendedBySourceDetail[];
  pendingTargets?: PendingAmendmentDetail[];
}

interface AdminCollection {
  id: string;
  name: string;
  description?: string;
}

interface IngestJobState {
  id: string | null;
  status: "idle" | "running" | "success" | "error";
  step: "idle" | "parsing" | "migrating" | "ingesting" | "completed" | "failed";
  targetLawId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  logs: string[];
}

interface OverviewResponse {
  collections: AdminCollection[];
  laws: AdminLaw[];
  lawOptions?: Array<{
    id: string;
    title: string;
    amends?: string;
    collections: string[];
  }>;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  stats: {
    totalLaws: number;
    readyToIngestCount: number;
    ingestedCount: number;
    totalChunks: number;
    totalCollections: number;
  };
  dbConnected: boolean;
  dbError: string | null;
  ingestJob: IngestJobState;
}

const LAW_TYPE_LABELS: Record<AdminLaw["type"], string> = {
  BO_LUAT: "Bộ luật",
  LUAT: "Luật",
  NGHI_DINH: "Nghị định",
  THONG_TU: "Thông tư",
  AN_LE: "Án lệ",
};

const AUTHORITY_LABELS: Record<AdminLaw["authority"], string> = {
  QUOC_HOI: "Quốc hội",
  CHINH_PHU: "Chính phủ",
  TOA_AN_TOI_CAO: "Tòa án nhân dân tối cao",
  BO_TU_PHAP: "Bộ Tư pháp",
};

const STATUS_LABELS: Record<AdminLaw["status"], string> = {
  ACTIVE: "Đang có hiệu lực",
  AMENDED: "Đã sửa đổi",
  EXPIRED: "Hết hiệu lực",
};

function formatDuration(startedAt: string | null, finishedAt: string | null): string | null {
  if (!startedAt || !finishedAt) return null;
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${ms} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)} giây`;
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  return `${mins} phút ${remSec} giây`;
}

interface IngestSummaryItem {
  kind: "indexed" | "patched" | "cached" | "skipped";
  text: string;
}

function summarizeIngestLogs(logs: string[]): {
  headline: string | null;
  items: IngestSummaryItem[];
} {
  const items: IngestSummaryItem[] = [];
  let headline: string | null = null;

  for (const raw of logs) {
    const line = raw.trim();

    const mIngested = /^Ingested ([^:]+): (\d+) chunks(?:\s+\((\d+) articles, (\d+) clauses\))? embedded\./.exec(line);
    if (mIngested) {
      const chunksStr = Number(mIngested[2]).toLocaleString("vi-VN");
      const artNum = mIngested[3] ? Number(mIngested[3]) : null;
      const clauseNum = mIngested[4] ? Number(mIngested[4]) : null;
      const detailParts: string[] = [];
      if (artNum !== null && artNum > 0) detailParts.push(`${artNum.toLocaleString("vi-VN")} điều`);
      if (clauseNum !== null && clauseNum > 0) detailParts.push(`${clauseNum.toLocaleString("vi-VN")} khoản`);
      const detailSuffix = detailParts.length > 0 ? ` (${detailParts.join(", ")})` : "";
      items.push({
        kind: "indexed",
        text: `${mIngested[1]}: Đã nạp mới/cập nhật ${chunksStr} chunks${detailSuffix}`,
      });
      continue;
    }

    const mApplied = /^Applied amendment ([^\s]+) -> \[([^\]]+)\]: (\d+) patch\(es\)\./.exec(line);
    if (mApplied) {
      items.push({
        kind: "patched",
        text: `${mApplied[1]} → ${mApplied[2]}: Đã áp dụng ${mApplied[3]} bản vá (sửa đổi/bổ sung/bãi bỏ)`,
      });
      continue;
    }

    const mEmbedded = /^Applied embedded patches from ([^\s]+) -> \[([^\]]+)\]: (\d+) patch\(es\)\./.exec(line);
    if (mEmbedded) {
      items.push({
        kind: "patched",
        text: `Tự động vá từ ${mEmbedded[1]} → ${mEmbedded[2]}: ${mEmbedded[3]} điều khoản sửa đổi/bãi bỏ`,
      });
      continue;
    }

    const mUnchanged = /^Updated metadata for ([^;]+); source unchanged/.exec(line);
    if (mUnchanged) {
      items.push({
        kind: "cached",
        text: `${mUnchanged[1]}: Dữ liệu không đổi (tái sử dụng embeddings)`,
      });
      continue;
    }

    const mAmendUnchanged = /^Amendment ([^\s]+) unchanged; patches reused\./.exec(line);
    if (mAmendUnchanged) {
      items.push({
        kind: "cached",
        text: `${mAmendUnchanged[1]}: Bản vá không đổi (giữ nguyên)`,
      });
      continue;
    }

    const mSkip = /^Skipping embedded patches from ([^\s]+) -> ([^\s]+)/.exec(line);
    if (mSkip) {
      items.push({
        kind: "skipped",
        text: `${mSkip[1]} → ${mSkip[2]}: Chờ ${mSkip[2]} được nạp vào DB để tự động vá`,
      });
      continue;
    }

    const mComplete = /^Ingest complete: (\d+) document\(s\) indexed, (\d+) amendment\(s\) applied, (\d+) unchanged\./.exec(line);
    if (mComplete) {
      headline = `${mComplete[1]} văn bản nạp mới, ${mComplete[2]} đợt sửa đổi/bổ sung đã vá, ${mComplete[3]} văn bản tái sử dụng cache`;
    }
  }

  return { headline, items };
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function slugifyVietnamese(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export const AdminLawIngestView: React.FC = () => {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"ALL" | "INGESTED" | "MISSING_SOURCE" | "AMENDMENT">("ALL");
  const [selectedCollection, setSelectedCollection] = useState<string>("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const LAWS_PER_PAGE = 10;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterMode, selectedCollection]);

  // Job & logs UI
  const [ingestJob, setIngestJob] = useState<IngestJobState | null>(null);
  const [showLogs, setShowLogs] = useState(true);
  const logEndRef = useRef<HTMLDivElement>(null);

  // Law Upload / Edit Modal
  const [isLawModalOpen, setIsLawModalOpen] = useState(false);
  const [lawModalMode, setLawModalMode] = useState<"create" | "upload" | "edit">("create");
  const [editingLaw, setEditingLaw] = useState<AdminLaw | null>(null);
  const [formId, setFormId] = useState("");
  const [formIdTouched, setFormIdTouched] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formCode, setFormCode] = useState("");
  const [formType, setFormType] = useState<AdminLaw["type"]>("LUAT");
  const [formAuthority, setFormAuthority] = useState<AdminLaw["authority"]>("QUOC_HOI");
  const [formIssuedDate, setFormIssuedDate] = useState("");
  const [formEffectiveDate, setFormEffectiveDate] = useState("");
  const [formStatus, setFormStatus] = useState<AdminLaw["status"]>("ACTIVE");
  const [formAmendsMode, setFormAmendsMode] = useState<"none" | "single" | "multi">("none");
  const [formAmends, setFormAmends] = useState("");
  const [formAmendsMulti, setFormAmendsMulti] = useState<AmendsTarget[]>([]);
  const [formOfficialUrl, setFormOfficialUrl] = useState("");
  const [formCollections, setFormCollections] = useState<string[]>(["vn-law"]);
  const [existingSources, setExistingSources] = useState<SourceDetail[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [submittingLaw, setSubmittingLaw] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Collection Modal
  const [isCollectionModalOpen, setIsCollectionModalOpen] = useState(false);
  const [colId, setColId] = useState("");
  const [colName, setColName] = useState("");
  const [colDesc, setColDesc] = useState("");
  const [savingCol, setSavingCol] = useState(false);

  // Inline quick-add collection inside Law Modal
  const [inlineColOpen, setInlineColOpen] = useState(false);
  const [inlineColName, setInlineColName] = useState("");
  const [inlineColId, setInlineColId] = useState("");
  const [inlineColIdTouched, setInlineColIdTouched] = useState(false);
  const [inlineColSaving, setInlineColSaving] = useState(false);
  const [inlineColError, setInlineColError] = useState<string | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<AdminLaw | null>(null);
  const [deleteFromDb, setDeleteFromDb] = useState(true);
  const [deleting, setDeleting] = useState(false);

  // Law timeline / detail modal
  const [detailLawId, setDetailLawId] = useState<string | null>(null);
  const [downloadMenuLawId, setDownloadMenuLawId] = useState<string | null>(null);

  const triggerDownload = (lawId: string, index = 0) => {
    const link = document.createElement("a");
    link.href = `/api/admin/laws/${encodeURIComponent(lawId)}/download?index=${index}`;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const fetchOverview = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        page: String(currentPage),
        pageSize: String(LAWS_PER_PAGE),
        filter: filterMode,
        collection: selectedCollection,
      });
      if (searchQuery.trim()) {
        params.set("q", searchQuery.trim());
      }
      const res = await fetch(`/api/admin/overview?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as OverviewResponse;
      setOverview(data);
      setIngestJob(data.ingestJob);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể tải dữ liệu quản trị.");
    } finally {
      setLoading(false);
    }
  }, [currentPage, filterMode, selectedCollection, searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchOverview();
    }, searchQuery ? 250 : 0);
    return () => clearTimeout(timer);
  }, [fetchOverview, searchQuery]);

  // Poll ingest status while running
  useEffect(() => {
    if (ingestJob?.status !== "running") return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/ingest/status");
        if (!res.ok) return;
        const job = (await res.json()) as IngestJobState;
        setIngestJob(job);
        if (job.status !== "running") {
          fetchOverview();
        }
      } catch {
        // ignore transient polling error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [ingestJob?.status, fetchOverview]);

  useEffect(() => {
    if (showLogs && ingestJob?.status === "running") {
      logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [ingestJob?.logs?.length, showLogs, ingestJob?.status]);

  const openCreateModal = () => {
    setLawModalMode("create");
    setEditingLaw(null);
    setFormId("");
    setFormIdTouched(false);
    setFormTitle("");
    setFormCode("");
    setFormType("LUAT");
    setFormAuthority("QUOC_HOI");
    setFormIssuedDate(new Date().toISOString().slice(0, 10));
    setFormEffectiveDate(new Date().toISOString().slice(0, 10));
    setFormStatus("ACTIVE");
    setFormAmendsMode("none");
    setFormAmends("");
    setFormAmendsMulti([]);
    setFormOfficialUrl("");
    setFormCollections(["vn-law"]);
    setExistingSources([]);
    setSelectedFiles([]);
    setInlineColOpen(false);
    setInlineColName("");
    setInlineColId("");
    setInlineColIdTouched(false);
    setInlineColError(null);
    setModalError(null);
    setIsLawModalOpen(true);
  };

  const openEditModal = (law: AdminLaw, mode: "upload" | "edit" = "edit") => {
    setLawModalMode(mode);
    setEditingLaw(law);
    setFormId(law.id);
    setFormIdTouched(true);
    setFormTitle(law.title);
    setFormCode(law.code);
    setFormType(law.type);
    setFormAuthority(law.authority);
    setFormIssuedDate(law.issuedDate);
    setFormEffectiveDate(law.effectiveDate);
    setFormStatus(law.status);
    if (Array.isArray(law.amends)) {
      setFormAmendsMode("multi");
      setFormAmends("");
      setFormAmendsMulti(law.amends.map((a) => ({ targetId: a.targetId, match: a.match ?? "", article: a.article })));
    } else if (typeof law.amends === "string" && law.amends.trim()) {
      setFormAmendsMode("single");
      setFormAmends(law.amends);
      setFormAmendsMulti([]);
    } else {
      setFormAmendsMode("none");
      setFormAmends("");
      setFormAmendsMulti([]);
    }
    setFormOfficialUrl(law.officialUrl || "");
    setFormCollections(law.collections.length > 0 ? law.collections : ["vn-law"]);
    setExistingSources(law.sourceDetails.filter((s) => s.path && s.exists));
    setSelectedFiles([]);
    setInlineColOpen(false);
    setInlineColName("");
    setInlineColId("");
    setInlineColIdTouched(false);
    setInlineColError(null);
    setModalError(null);
    setIsLawModalOpen(true);
  };

  const handleTitleChange = (val: string) => {
    setFormTitle(val);
    if (!editingLaw && !formIdTouched) {
      setFormId(slugifyVietnamese(val));
    }
  };

  const handleAddFiles = (files: FileList | null) => {
    if (!files) return;
    const valid: File[] = [];
    const invalid: string[] = [];
    Array.from(files).forEach((f) => {
      const lower = f.name.toLowerCase();
      if (lower.endsWith(".docx") || lower.endsWith(".pdf") || lower.endsWith(".doc")) {
        valid.push(f);
      } else {
        invalid.push(f.name);
      }
    });
    if (invalid.length > 0) {
      setModalError(`Chỉ hỗ trợ file .doc, .docx hoặc .pdf (bỏ qua: ${invalid.join(", ")})`);
    } else {
      setModalError(null);
    }
    if (valid.length > 0) {
      setSelectedFiles((prev) => [...prev, ...valid]);
    }
  };

  const handleToggleCollection = (colIdValue: string) => {
    setFormCollections((prev) =>
      prev.includes(colIdValue) ? prev.filter((c) => c !== colIdValue) : [...prev, colIdValue]
    );
  };

  const handleSubmitLaw = async (autoIngest: boolean) => {
    setModalError(null);
    if (!formTitle.trim() || !formCode.trim()) {
      setModalError("Vui lòng nhập đầy đủ Tên văn bản và Số hiệu văn bản.");
      return;
    }
    if (!formIssuedDate || !formEffectiveDate) {
      setModalError("Vui lòng chọn Ngày ban hành và Ngày có hiệu lực.");
      return;
    }
    if (autoIngest && selectedFiles.length === 0 && existingSources.length === 0) {
      setModalError("Vui lòng tải lên ít nhất 1 file (.docx hoặc .pdf) để tự động ingest.");
      return;
    }

    setSubmittingLaw(true);
    try {
      const targetId = (formId.trim() || slugifyVietnamese(formTitle)).trim();
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(targetId)) {
        setModalError(
          "Mã định danh (ID) chỉ được chứa chữ thường không dấu (a-z), số (0-9), dấu gạch ngang (-) và tối đa 64 ký tự."
        );
        setSubmittingLaw(false);
        return;
      }
      if (!editingLaw && lawOptions.some((l) => l.id === targetId)) {
        setModalError(`Mã định danh (ID) "${targetId}" đã tồn tại. Vui lòng nhập mã khác.`);
        setSubmittingLaw(false);
        return;
      }

      const fd = new FormData();
      fd.append("mode", editingLaw ? "edit" : "create");
      fd.append("id", targetId);
      fd.append("title", formTitle.trim());
      fd.append("code", formCode.trim());
      fd.append("type", formType);
      fd.append("authority", formAuthority);
      fd.append("issuedDate", formIssuedDate);
      fd.append("effectiveDate", formEffectiveDate);
      fd.append("status", formStatus);
      fd.append("officialUrl", formOfficialUrl.trim());
      if (formAmendsMode === "single" && formAmends.trim()) {
        fd.append("amends", formAmends.trim());
      } else if (formAmendsMode === "multi") {
        const validTargets = formAmendsMulti
          .filter((item) => item.targetId.trim() && (item.match?.trim() || item.article !== undefined))
          .map((item) => ({
            targetId: item.targetId.trim(),
            ...(item.match?.trim() ? { match: item.match.trim() } : {}),
            ...(item.article !== undefined ? { article: item.article } : {}),
          }));
        fd.append("amends", validTargets.length > 0 ? JSON.stringify(validTargets) : "");
      } else {
        fd.append("amends", "");
      }
      fd.append(
        "collections",
        JSON.stringify(formCollections.length > 0 ? formCollections : ["vn-law"])
      );
      fd.append(
        "existingSources",
        JSON.stringify(existingSources.map((s) => ({ path: s.path, ...(s.part ? { part: s.part } : {}) })))
      );
      fd.append("autoIngest", autoIngest ? "true" : "false");

      selectedFiles.forEach((file) => {
        fd.append("files", file);
      });

      const res = await fetch("/api/admin/laws/upload", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Không thể lưu văn bản luật.");
      }

      if (data.ingestJob) {
        setIngestJob(data.ingestJob);
        if (autoIngest) setShowLogs(true);
      }
      setIsLawModalOpen(false);
      await fetchOverview();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Đã xảy ra lỗi.");
    } finally {
      setSubmittingLaw(false);
    }
  };

  const handleStartIngest = async (lawId?: string) => {
    try {
      const res = await fetch("/api/admin/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(lawId ? { lawId } : {}),
      });
      const data = await res.json();
      if (data.ingestJob) {
        setIngestJob(data.ingestJob);
        setShowLogs(true);
      }
      if (!res.ok) {
        setErrorMsg(data.error || "Không thể bắt đầu ingest.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Lỗi kết nối API.");
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!colId.trim() || !colName.trim()) return;
    setSavingCol(true);
    try {
      const res = await fetch("/api/admin/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: colId.trim(),
          name: colName.trim(),
          description: colDesc.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Lỗi tạo bộ sưu tập");
      setColId("");
      setColName("");
      setColDesc("");
      await fetchOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể tạo bộ sưu tập.");
    } finally {
      setSavingCol(false);
    }
  };

  const handleInlineCreateCollection = async () => {
    const trimmedName = inlineColName.trim();
    const targetId = (inlineColId.trim() || slugifyVietnamese(trimmedName)).trim();
    if (!trimmedName || !targetId) {
      setInlineColError("Vui lòng nhập tên bộ sưu tập.");
      return;
    }

    setInlineColSaving(true);
    setInlineColError(null);
    try {
      const res = await fetch("/api/admin/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: targetId,
          name: trimmedName,
          description: "",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Lỗi tạo bộ sưu tập");
      await fetchOverview();
      setFormCollections((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setInlineColName("");
      setInlineColId("");
      setInlineColIdTouched(false);
      setInlineColOpen(false);
    } catch (err) {
      setInlineColError(err instanceof Error ? err.message : "Không thể tạo bộ sưu tập.");
    } finally {
      setInlineColSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/admin/laws/${encodeURIComponent(deleteTarget.id)}?deleteFromDb=${deleteFromDb ? "true" : "false"}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Không thể xóa văn bản.");
      setDeleteTarget(null);
      await fetchOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Lỗi khi xóa văn bản.");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const laws = overview?.laws ?? [];
  const lawOptions = overview?.lawOptions ?? laws;
  const collections = overview?.collections ?? [];

  const totalPages = overview?.pagination?.totalPages ?? 1;
  const safeCurrentPage = Math.min(overview?.pagination?.page ?? currentPage, totalPages);
  const paginatedLaws = laws;

  const visiblePageCount = Math.min(3, totalPages);
  const startPage = Math.max(1, Math.min(safeCurrentPage - 1, totalPages - visiblePageCount + 1));
  const visiblePages = Array.from({ length: visiblePageCount }, (_, i) => startPage + i);

  const isRunning = ingestJob?.status === "running";

  const stepLabels: Array<{ key: IngestJobState["step"]; label: string }> = [
    { key: "parsing", label: "1. Parse tài liệu (.docx/.pdf)" },
    { key: "migrating", label: "2. Kiểm tra Schema DB" },
    { key: "ingesting", label: "3. Tạo Embeddings & Nạp RAG" },
  ];

  return (
    <div className="max-w-6xl w-full mx-auto py-6 px-4 sm:px-6 space-y-6">
      {/* Top Title & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Database className="h-6 w-6 shrink-0 text-slate-700 dark:text-slate-200" />
            Quản trị Kho Luật & Tự động Ingest
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Tải trực tiếp file bộ luật (.docx, .pdf) để hệ thống tự động phân tách Điều/Khoản và nạp vào cơ sở dữ liệu RAG.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <button
            onClick={() => setIsCollectionModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            <FolderPlus className="h-4 w-4 shrink-0" />
            Bộ sưu tập
          </button>

          <button
            onClick={() => handleStartIngest()}
            disabled={isRunning}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {isRunning && !ingestJob?.targetLawId ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 shrink-0" />
            )}
            Ingest tất cả
          </button>

          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 shadow-xs transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4 shrink-0" />
            Nạp bộ luật mới
          </button>
        </div>
      </div>

      {/* Error / DB Warning */}
      {errorMsg && (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="p-1 hover:opacity-75">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {overview && !overview.dbConnected && (
        <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Chưa kết nối được PostgreSQL</div>
            <div className="opacity-90 mt-0.5">
              Bạn vẫn có thể tải file và quản lý cấu hình, nhưng bước nạp DB sẽ cần PostgreSQL chạy (ví dụ: <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50">docker compose up -d</code>). Chi tiết: {overview.dbError}
            </div>
          </div>
        </div>
      )}

      {/* Live Ingest Job Status Banner */}
      {ingestJob && ingestJob.status !== "idle" && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 overflow-hidden shadow-xs">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {ingestJob.status === "running" && (
                <div className="h-9 w-9 rounded-xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 flex items-center justify-center shrink-0">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              )}
              {ingestJob.status === "success" && (
                <div className="h-9 w-9 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
              )}
              {ingestJob.status === "error" && (
                <div className="h-9 w-9 rounded-xl bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-300 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-5 w-5" />
                </div>
              )}

              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {ingestJob.status === "running"
                    ? `Đang tự động ingest${ingestJob.targetLawId ? ` (${ingestJob.targetLawId})` : " toàn bộ"}...`
                    : ingestJob.status === "success"
                      ? `Hoàn tất ingest${ingestJob.targetLawId ? ` (${ingestJob.targetLawId})` : ""}`
                      : `Ingest thất bại${ingestJob.error ? `: ${ingestJob.error}` : ""}`}
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {stepLabels.map((s) => {
                    const order = ["parsing", "migrating", "ingesting", "completed"];
                    const curIdx = order.indexOf(ingestJob.step);
                    const thisIdx = order.indexOf(s.key);
                    const done = ingestJob.status === "success" || (curIdx > thisIdx && ingestJob.step !== "failed");
                    const active = ingestJob.status === "running" && ingestJob.step === s.key;
                    return (
                      <span
                        key={s.key}
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                          done
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                            : active
                              ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 animate-pulse"
                              : "bg-slate-200/70 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {s.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              onClick={() => setShowLogs((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 self-start sm:self-center"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>{showLogs ? "Ẩn log" : "Xem log"}</span>
              {showLogs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {ingestJob.status === "success" && (() => {
            const summary = summarizeIngestLogs(ingestJob.logs);
            const duration = formatDuration(ingestJob.startedAt, ingestJob.finishedAt);
            if (!summary.headline && summary.items.length === 0 && !duration) return null;
            return (
              <div className="px-4 pb-3.5 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/40 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                    {summary.headline || "Đã cập nhật dữ liệu pháp luật thành công"}
                  </span>
                  {duration && (
                    <span className="text-[11px] font-medium text-emerald-700/80 dark:text-emerald-400/80">
                      Thời gian xử lý: {duration}
                    </span>
                  )}
                </div>
                {summary.items.length > 0 && (
                  <ul className="space-y-1 text-xs">
                    {summary.items.map((item, i) => (
                      <li key={i} className="flex items-center gap-2 leading-5">
                        <span
                          className={`shrink-0 font-bold leading-none ${
                            item.kind === "indexed"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : item.kind === "patched"
                                ? "text-purple-600 dark:text-purple-400"
                                : item.kind === "skipped"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-slate-400"
                          }`}
                        >
                          {item.kind === "indexed"
                            ? "✓"
                            : item.kind === "patched"
                              ? "⚡"
                              : item.kind === "skipped"
                                ? "⚠"
                                : "•"}
                        </span>
                        <span className="text-slate-700 dark:text-slate-200">{item.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}

          {showLogs && ingestJob.logs.length > 0 && (
            <div className="bg-slate-950 text-slate-200 font-mono text-[11px] p-3.5 max-h-56 overflow-y-auto border-t border-slate-800 space-y-0.5">
              {ingestJob.logs.map((line, idx) => (
                <div key={idx} className="whitespace-pre-wrap break-all leading-relaxed">
                  {line}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          )}
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/70">
          <div className="text-xs text-slate-500 dark:text-slate-400">Tổng văn bản</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {overview?.stats.totalLaws ?? "—"}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {overview?.stats.readyToIngestCount ?? 0} đã có file nguồn
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/70">
          <div className="text-xs text-slate-500 dark:text-slate-400">Đã nạp vào RAG</div>
          <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {overview?.stats.ingestedCount ?? "—"}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Văn bản đang phục vụ tra cứu</div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/70">
          <div className="text-xs text-slate-500 dark:text-slate-400">Tổng Điều/Khoản (Chunks)</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {overview ? overview.stats.totalChunks.toLocaleString("vi-VN") : "—"}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Vector embeddings đã đánh chỉ mục</div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/70">
          <div className="text-xs text-slate-500 dark:text-slate-400">Bộ sưu tập (Collections)</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {overview?.stats.totalCollections ?? "—"}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Phân nhóm lĩnh vực pháp lý</div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo tên bộ luật, số hiệu (91/2015/QH13) hoặc mã ID..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-white/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value as typeof filterMode)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="INGESTED">Đã ingest vào DB</option>
            <option value="MISSING_SOURCE">Chưa có file nguồn</option>
            <option value="AMENDMENT">Văn bản sửa đổi (Patch)</option>
          </select>

          <select
            value={selectedCollection}
            onChange={(e) => setSelectedCollection(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">Tất cả bộ sưu tập</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Laws List */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center text-slate-400 gap-2">
          <Loader2 className="h-6 w-6 animate-spin" />
          <span className="text-xs">Đang tải danh sách văn bản luật...</span>
        </div>
      ) : paginatedLaws.length === 0 ? (
        <div className="py-16 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
          <FileText className="h-10 w-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            Không tìm thấy văn bản nào phù hợp
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Thử thay đổi bộ lọc hoặc bấm "Nạp bộ luật mới" để tải lên tài liệu.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            {paginatedLaws.map((law) => {
            const isThisRunning = isRunning && ingestJob?.targetLawId === law.id;
            return (
              <div
                key={law.id}
                className="p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:border-slate-300 dark:hover:border-slate-700 transition-all shadow-2xs"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Info */}
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {!law.amends && law.ingested ? (
                        <button
                          type="button"
                          onClick={() => setDetailLawId(law.id)}
                          className="text-left text-sm sm:text-base font-bold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 hover:underline transition-colors"
                          title="Bấm để xem chi tiết bộ luật và lịch sử sửa đổi theo mốc thời gian"
                        >
                          {law.title}
                        </button>
                      ) : (
                        <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          {law.title}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {law.code}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {LAW_TYPE_LABELS[law.type] || law.type}
                      </span>
                      {!law.amends && law.ingested && (law.dbInfo?.articleCount ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60">
                          {(law.dbInfo?.articleCount ?? 0).toLocaleString("vi-VN")} điều
                          {(law.dbInfo?.clauseCount ?? 0) > 0
                            ? ` • ${(law.dbInfo?.clauseCount ?? 0).toLocaleString("vi-VN")} khoản`
                            : ""}
                        </span>
                      )}
                      {law.amends && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/40 text-[11px] font-medium text-purple-700 dark:text-purple-300 border border-purple-200/60 dark:border-purple-800/60">
                          <GitBranch className="h-3 w-3" />
                          {Array.isArray(law.amends)
                            ? `Sửa đổi ${law.amends.length} luật: ${law.amends.map((a) => a.targetId).join(", ")}`
                            : `Sửa đổi: ${law.amends}`}
                        </span>
                      )}
                      {!law.amends && (law.dbInfo?.amendedTargets?.length ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/40 text-[11px] font-medium text-purple-700 dark:text-purple-300 border border-purple-200/60 dark:border-purple-800/60">
                          <GitBranch className="h-3 w-3" />
                          Tự động vá: {law.dbInfo?.amendedTargets?.join(", ")}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        ID: <code className="text-slate-700 dark:text-slate-300">{law.id}</code>
                      </span>
                      <span>Ban hành: {law.issuedDate}</span>
                      <span>Hiệu lực: {law.effectiveDate}</span>
                      <span>{STATUS_LABELS[law.status] || law.status}</span>
                    </div>

                    {/* Collections */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-slate-400 mr-0.5" />
                      {law.collections.map((cId) => {
                        const colObj = collections.find((c) => c.id === cId);
                        return (
                          <span
                            key={cId}
                            className="px-2 py-0.5 rounded-full text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          >
                            {colObj?.name || cId}
                          </span>
                        );
                      })}
                    </div>

                    {/* Source files & DB Status */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {law.hasValidSources ? (
                        law.sourceDetails.map((src, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50 text-[11px] text-emerald-700 dark:text-emerald-300"
                          >
                            <FileCheck className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate max-w-[220px]">
                              {src.path.split("/").pop()}
                            </span>
                            <span className="opacity-75">({formatBytes(src.sizeBytes)})</span>
                          </span>
                        ))
                      ) : (
                        <button
                          onClick={() => openEditModal(law, "upload")}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
                        >
                          <UploadCloud className="h-3.5 w-3.5" />
                          Chưa có file nguồn — Bấm để tải file lên
                        </button>
                      )}

                      {law.ingested && law.dbInfo ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/50 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                          <Database className="h-3.5 w-3.5" />
                          {law.amends
                            ? `Đã vá DB • ${(law.dbInfo.patchCount ?? 0).toLocaleString("vi-VN")} patches`
                            : `Đã nạp DB • ${law.dbInfo.chunkCount.toLocaleString("vi-VN")} chunks${
                                (law.dbInfo.patchCount ?? 0) > 0
                                  ? ` + ${(law.dbInfo.patchCount ?? 0).toLocaleString("vi-VN")} patches`
                                  : ""
                              }`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          Chưa nạp DB
                        </span>
                      )}
                    </div>

                    {/* Chi tiết sửa đổi liên quan & các luật chờ dữ liệu trong kho */}
                    {((law.amendedBySources?.length ?? 0) > 0 ||
                      (law.appliedTargets?.length ?? 0) > 0 ||
                      (law.pendingTargets?.length ?? 0) > 0) && (
                      <div className="mt-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 space-y-1.5 text-[11px]">
                        {(law.amendedBySources?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Đã cập nhật sửa đổi từ:
                            </span>
                            {law.amendedBySources!.map((src, idx) => {
                              const parts: string[] = [];
                              if (src.modifiedCount > 0) parts.push(`${src.modifiedCount} sửa đổi`);
                              if (src.addedCount > 0) parts.push(`${src.addedCount} bổ sung`);
                              if (src.abolishedCount > 0) parts.push(`${src.abolishedCount} bãi bỏ`);
                              return (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200/60 dark:border-purple-800/60"
                                >
                                  <span className="font-semibold">{src.sourceCode}</span>
                                  <span className="opacity-80">({parts.join(", ")})</span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {(law.appliedTargets?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Đã áp dụng vào:
                            </span>
                            {law.appliedTargets!.map((t, idx) => {
                              const parts: string[] = [];
                              if (t.modifiedCount > 0) parts.push(`${t.modifiedCount} sửa đổi`);
                              if (t.addedCount > 0) parts.push(`${t.addedCount} bổ sung`);
                              if (t.abolishedCount > 0) parts.push(`${t.abolishedCount} bãi bỏ`);
                              return (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60"
                                >
                                  <span className="font-semibold">{t.targetTitle}</span>
                                  <span className="opacity-80">({parts.join(", ")})</span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {(law.pendingTargets?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-amber-700 dark:text-amber-400">
                              Sửa đổi liên quan chưa có dữ liệu trong kho:
                            </span>
                            {law.pendingTargets!.map((p, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60"
                                title={
                                  p.reason === "NOT_IN_CONFIG"
                                    ? "Luật này chưa được thêm vào danh mục kho luật; khi nạp sau sẽ tự động vá."
                                    : "Luật này đã khai báo nhưng chưa nạp file vào DB; khi nạp sẽ tự động vá."
                                }
                              >
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span className="font-medium">{p.lawName}</span>
                                <span className="opacity-80">({p.patchCount} mục — chờ nạp luật)</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center gap-2 shrink-0 self-start lg:self-center">
                    <div className="relative">
                      <button
                        onClick={() => {
                          if (!law.hasValidSources) return;
                          if (law.sourceDetails.length <= 1) {
                            triggerDownload(law.id, 0);
                          } else {
                            setDownloadMenuLawId((prev) => (prev === law.id ? null : law.id));
                          }
                        }}
                        disabled={!law.hasValidSources}
                        title={
                          law.hasValidSources
                            ? "Tải xuống file văn bản đã nạp"
                            : "Chưa có file nguồn để tải xuống"
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Tải file
                      </button>

                      {downloadMenuLawId === law.id && law.sourceDetails.length > 1 && (
                        <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl py-1 z-30 text-xs">
                          {law.sourceDetails.map((src, idx) => (
                            <button
                              key={src.path}
                              type="button"
                              onClick={() => {
                                triggerDownload(law.id, idx);
                                setDownloadMenuLawId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-between gap-2"
                            >
                              <span className="truncate font-medium">
                                Phần {src.part ?? idx + 1}: {src.path.split("/").pop()}
                              </span>
                              <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            </button>
                          ))}
                          <div className="border-t border-slate-100 dark:border-slate-700 mt-1 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                law.sourceDetails.forEach((_, idx) => triggerDownload(law.id, idx));
                                setDownloadMenuLawId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold text-slate-900 dark:text-white"
                            >
                              Tải tất cả ({law.sourceDetails.length} phần)
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={() => openEditModal(law, "edit")}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Sửa
                    </button>

                    <button
                      onClick={() => handleStartIngest(law.id)}
                      disabled={!law.hasValidSources || isRunning}
                      title={
                        !law.hasValidSources
                          ? "Cần tải lên file .docx hoặc .pdf trước khi ingest"
                          : "Phân tách Điều/Khoản và nạp vào RAG"
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-40 transition-colors"
                    >
                      {isThisRunning ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      Ingest
                    </button>

                    <button
                      onClick={() => {
                        setDeleteTarget(law);
                        setDeleteFromDb(true);
                      }}
                      className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 hover:border-red-200 dark:hover:text-red-400 dark:hover:border-red-900 transition-colors"
                      title="Xóa văn bản"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safeCurrentPage <= 1}
              aria-label="Trang trước"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:text-slate-300 dark:disabled:text-slate-600 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            {visiblePages.map((pageNum) => {
              const isActive = pageNum === safeCurrentPage;
              return (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setCurrentPage(pageNum)}
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-full text-sm transition-colors ${
                    isActive
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-semibold shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  }`}
                >
                  {pageNum}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safeCurrentPage >= totalPages}
              aria-label="Trang sau"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:text-slate-300 dark:disabled:text-slate-600 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Upload / Edit Law Modal */}
      {isLawModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-xs">
          <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-6 text-slate-800 dark:text-slate-100 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {lawModalMode === "upload" && editingLaw
                    ? `Tải file nguồn: ${editingLaw.title}`
                    : lawModalMode === "edit" && editingLaw
                      ? `Chỉnh sửa thông tin: ${editingLaw.title}`
                      : "Nạp bộ luật mới vào hệ thống"}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Tải lên file .doc, .docx hoặc .pdf và chỉnh sửa thông tin văn bản — hệ thống tự động lưu và cấu hình nguồn.
                </p>
              </div>
              <button
                onClick={() => setIsLawModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            {/* Drag & Drop File Uploader */}
            {true && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                File văn bản luật (.docx hoặc .pdf — hỗ trợ chọn nhiều phần PDF)
              </label>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleAddFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition-all ${
                  isDragging
                    ? "border-slate-900 bg-slate-50 dark:border-white dark:bg-slate-800"
                    : "border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 bg-slate-50/50 dark:bg-slate-800/30"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".doc,.docx,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => handleAddFiles(e.target.files)}
                />
                <UploadCloud className="h-8 w-8 text-slate-400 mx-auto mb-2" />
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Kéo thả file vào đây hoặc bấm để chọn file từ máy tính
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Hỗ trợ Word (.docx) và PDF (.pdf). Có thể chọn nhiều file PDF nếu văn bản chia làm nhiều phần.
                </div>
              </div>

              {/* Existing files (when editing) */}
              {existingSources.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-medium text-slate-500">File hiện có trên hệ thống:</div>
                  {existingSources.map((src, idx) => (
                    <div
                      key={src.path}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span className="truncate font-medium text-emerald-800 dark:text-emerald-200">
                          {src.path.split("/").pop()}
                        </span>
                        <span className="text-[11px] text-emerald-600/80">
                          ({formatBytes(src.sizeBytes)})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExistingSources((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-400 hover:text-red-500 p-1"
                        title="Gỡ file này"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Newly selected files */}
              {selectedFiles.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-medium text-slate-500">File mới sẽ tải lên:</div>
                  {selectedFiles.map((file, idx) => (
                    <div
                      key={`${file.name}-${idx}`}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/50 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-4 w-4 text-blue-600 shrink-0" />
                        <span className="truncate font-medium text-blue-900 dark:text-blue-200">
                          {selectedFiles.length > 1 ? `Phần ${idx + 1}: ` : ""}
                          {file.name}
                        </span>
                        <span className="text-[11px] text-blue-600/80">
                          ({formatBytes(file.size)})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-400 hover:text-red-500 p-1"
                        title="Xóa file khỏi danh sách"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}

            {/* Metadata Grid */}
            {lawModalMode !== "upload" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Tên văn bản luật *</label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  placeholder="Ví dụ: Luật Nhà ở 2023"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Số hiệu văn bản *</label>
                <input
                  type="text"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value)}
                  placeholder="Ví dụ: 27/2023/QH15"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Mã định danh (ID)</label>
                <input
                  type="text"
                  value={formId}
                  disabled={Boolean(editingLaw)}
                  onChange={(e) => {
                    setFormIdTouched(true);
                    setFormId(e.target.value);
                  }}
                  placeholder="Tự động tạo từ tên văn bản"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Loại văn bản</label>
                <select
                  value={formType}
                  onChange={(e) => setFormType(e.target.value as AdminLaw["type"])}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {Object.entries(LAW_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">Cơ quan ban hành</label>
                <select
                  value={formAuthority}
                  onChange={(e) => setFormAuthority(e.target.value as AdminLaw["authority"])}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {Object.entries(AUTHORITY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">Ngày ban hành *</label>
                <input
                  type="date"
                  value={formIssuedDate}
                  onChange={(e) => setFormIssuedDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Ngày có hiệu lực *</label>
                <input
                  type="date"
                  value={formEffectiveDate}
                  onChange={(e) => setFormEffectiveDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Trạng thái hiệu lực</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as AdminLaw["status"])}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {Object.entries(STATUS_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1.5">
                  Sửa đổi, bổ sung cho văn bản (nếu có)
                </label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {(
                    [
                      { id: "none", label: "Văn bản gốc" },
                      { id: "single", label: "Sửa đổi 1 luật" },
                      { id: "multi", label: "1 luật sửa nhiều luật" },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setFormAmendsMode(mode.id);
                        if (mode.id === "multi" && formAmendsMulti.length === 0) {
                          setFormAmendsMulti([{ targetId: "", match: "" }]);
                        }
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                        formAmendsMode === mode.id
                          ? "bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-700"
                          : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {formAmendsMode === "single" && (
                  <select
                    value={formAmends}
                    onChange={(e) => setFormAmends(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">— Chọn văn bản gốc —</option>
                    {laws
                      .filter((l) => l.id !== formId && !l.amends)
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title} ({l.id})
                        </option>
                      ))}
                  </select>
                )}

                {formAmendsMode === "multi" && (
                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Ánh xạ từng Điều trong luật sửa đổi tới đúng văn bản gốc (VD: từ khóa tiêu đề Điều <code className="px-1 bg-slate-200/70 dark:bg-slate-700 rounded">Luật Thương mại</code>). Các luật chưa nạp sẽ tự động bỏ qua.
                    </div>
                    {formAmendsMulti.map((entry, idx) => (
                      <div key={idx} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                        <select
                          value={entry.targetId}
                          onChange={(e) => {
                            const nextTargetId = e.target.value;
                            const targetLaw = lawOptions.find((l) => l.id === nextTargetId);
                            setFormAmendsMulti((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      targetId: nextTargetId,
                                      match: row.match || (targetLaw ? targetLaw.title.replace(/\s+\d{4}$/, "") : ""),
                                    }
                                  : row
                              )
                            );
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        >
                          <option value="">— Chọn luật đích —</option>
                          {laws
                            .filter((l) => l.id !== formId && !l.amends)
                            .map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.title} ({l.id})
                              </option>
                            ))}
                        </select>
                        <input
                          type="text"
                          value={entry.match ?? ""}
                          onChange={(e) =>
                            setFormAmendsMulti((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, match: e.target.value } : row))
                            )
                          }
                          placeholder="Từ khóa tiêu đề Điều (vd: Luật Thương mại)"
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setFormAmendsMulti((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 self-end sm:self-center"
                          title="Xóa dòng"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setFormAmendsMulti((prev) => [...prev, { targetId: "", match: "" }])}
                      className="inline-flex items-center gap-1 text-xs font-medium text-purple-600 dark:text-purple-400 hover:underline pt-1"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm luật đích
                    </button>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1.5">Bộ sưu tập (Collections)</label>
                <div className="flex flex-wrap gap-2">
                  {collections.map((c) => {
                    const active = formCollections.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleToggleCollection(c.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                          active
                            ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white"
                            : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setInlineColOpen((v) => !v);
                      setInlineColError(null);
                    }}
                    title="Thêm bộ sưu tập mới"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium border border-dashed border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm
                  </button>
                </div>
                {inlineColOpen && (
                  <div className="mt-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={inlineColName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setInlineColName(val);
                          if (!inlineColIdTouched) {
                            setInlineColId(slugifyVietnamese(val));
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleInlineCreateCollection();
                          }
                        }}
                        placeholder="Tên collection mới (vd: Tố tụng dân sự)"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        autoFocus
                      />
                      <input
                        type="text"
                        value={inlineColId}
                        onChange={(e) => {
                          setInlineColIdTouched(true);
                          setInlineColId(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleInlineCreateCollection();
                          }
                        }}
                        placeholder="Mã ID (tự tạo nếu để trống)"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                    {inlineColError && (
                      <div className="text-xs text-red-600 dark:text-red-400">{inlineColError}</div>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setInlineColOpen(false);
                          setInlineColError(null);
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={inlineColSaving || !inlineColName.trim()}
                        onClick={() => void handleInlineCreateCollection()}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-50"
                      >
                        {inlineColSaving && <Loader2 className="h-3 w-3 animate-spin" />}
                        Lưu collection
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">
                  Link nguồn chính thức (Tùy chọn, không bắt buộc)
                </label>
                <input
                  type="url"
                  value={formOfficialUrl}
                  onChange={(e) => setFormOfficialUrl(e.target.value)}
                  placeholder="https://vbpl.vn/... (có thể bỏ trống)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            )}

            {/* Footer buttons */}
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsLawModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Hủy
              </button>

              <button
                type="button"
                disabled={submittingLaw}
                onClick={() => handleSubmitLaw(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                {submittingLaw ? "Đang lưu..." : "Lưu cấu hình"}
              </button>

              <button
                type="button"
                disabled={submittingLaw || isRunning}
                onClick={() => handleSubmitLaw(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 shadow-xs"
              >
                {submittingLaw ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Lưu & Tự động Ingest ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collection Modal */}
      {isCollectionModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-6 space-y-5 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="h-4 w-4 text-slate-600 dark:text-slate-300" />
                  Quản lý Bộ sưu tập ({collections.length})
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Xem các bộ sưu tập hiện có, lọc văn bản theo lĩnh vực hoặc thêm/cập nhật bộ sưu tập mới.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCollectionModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Existing Collections List */}
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {collections.length === 0 ? (
                <div className="py-6 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Chưa có bộ sưu tập nào.
                </div>
              ) : (
                collections.map((c) => {
                  const docCount = lawOptions.filter((l) => l.collections.includes(c.id)).length;
                  return (
                    <div
                      key={c.id}
                      className="flex items-start justify-between gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {c.name}
                          </span>
                          <code className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-[11px] text-slate-700 dark:text-slate-200">
                            {c.id}
                          </code>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            • {docCount} văn bản
                          </span>
                        </div>
                        {c.description && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {c.description}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCollection(c.id);
                            setIsCollectionModalOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          Lọc xem
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setColId(c.id);
                            setColName(c.name);
                            setColDesc(c.description || "");
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          Sửa
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Add / Edit Collection Form */}
            <form
              onSubmit={handleCreateCollection}
              className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  {collections.some((c) => c.id === colId)
                    ? `Cập nhật bộ sưu tập (${colId})`
                    : "Thêm bộ sưu tập mới"}
                </span>
                {(colId || colName || colDesc) && (
                  <button
                    type="button"
                    onClick={() => {
                      setColId("");
                      setColName("");
                      setColDesc("");
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
                  >
                    Làm mới form
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Tên bộ sưu tập *</label>
                  <input
                    type="text"
                    required
                    value={colName}
                    onChange={(e) => {
                      setColName(e.target.value);
                      if (!colId) setColId(slugifyVietnamese(e.target.value));
                    }}
                    placeholder="Ví dụ: Pháp luật Hình sự"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Mã Collection (ID) *</label>
                  <input
                    type="text"
                    required
                    value={colId}
                    onChange={(e) => setColId(e.target.value)}
                    placeholder="criminal-law"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Mô tả</label>
                <textarea
                  rows={2}
                  value={colDesc}
                  onChange={(e) => setColDesc(e.target.value)}
                  placeholder="Mô tả phạm vi văn bản thuộc bộ sưu tập này..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsCollectionModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={savingCol}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-semibold disabled:opacity-50"
                >
                  {savingCol ? "Đang lưu..." : "Lưu bộ sưu tập"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Xác nhận xóa văn bản
            </h3>
            <p className="text-slate-600 dark:text-slate-300">
              Bạn có chắc chắn muốn xóa <strong>{deleteTarget.title}</strong> ({deleteTarget.id}) khỏi danh sách cấu hình?
            </p>

            <label className="flex items-center gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 cursor-pointer">
              <input
                type="checkbox"
                checked={deleteFromDb}
                onChange={(e) => setDeleteFromDb(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Đồng thời xóa dữ liệu Điều/Khoản & vector embeddings trong PostgreSQL</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-red-600 text-white font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "Đang xóa..." : "Xác nhận xóa"}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Law Timeline & Full-Text Detail Modal */}
      <LawTimelineModal lawId={detailLawId} onClose={() => setDetailLawId(null)} />
    </div>
  );
};

