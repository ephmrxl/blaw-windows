import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Clipboard,
  Download,
  FolderPlus,
  GitCompare,
  Highlighter,
  History,
  Link,
  ListTree,
  PanelRight,
  RefreshCw,
  Scale,
  ScrollText,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  addRegulationToFolder,
  createAnnotation,
  getAmendmentsForRegulation,
  getDecisionsForRegulation,
  getFolderIdsForRegulation,
  getRegulation,
  getRelationsForRegulation,
  listAnnotationsForRegulation,
  listAllRegulationRelations,
  listArticles,
  listCourseFolders,
  listRegulations,
  removeRegulationFromFolder,
  updateRegulationPdf,
  type AnnotationDetail,
  type Article,
  type ArticleAmendment,
  type CourseFolder,
  type DecisionWithLinks,
  type Regulation,
  type RegulationRelation,
  type RegulationRelationFull,
} from "../lib/db";
import {
  downloadPdf,
  onDownloadProgress,
  type PdfDownloadProgress,
} from "../lib/pdf-storage";
import { deriveFileNameFromUrl } from "../lib/pdf-utils";
import {
  COPY_CITATION_OPTIONS,
  buildArticleCopyText,
  type CopyCitationMode,
} from "../lib/citation";
import { HIGHLIGHT_COLORS, getHighlightColor, relationLabel } from "../lib/legal";
import {
  describeOnlineError,
  fetchRegulationDetailOnline,
  searchRegulationsOnline,
  type OnlineRegulationDetail,
} from "../lib/online";
import { StatusBadge } from "./StatusBadge";
import { DiffViewer } from "./DiffViewer";
import { LinkAmendmentDialog } from "./LinkAmendmentDialog";
import { NotesPanel } from "./NotesPanel";
import { OnlineRegulationPreviewDialogLazy } from "./lazyOnline";
import { PdfParseDialog } from "./PdfParseDialog";
import { PdfViewerLazy } from "./lazyPdfViewer";
import { ArticleRefText } from "./ArticleRefText";
import { ChronologyRelationsPanel } from "./ChronologyRelationsPanel";
import { DecisionSummaryDialog } from "./DecisionSummaryDialog";

interface LegalReaderProps {
  regulationId: number;
  highlightArticleId: number | null;
  onBack: () => void;
  onNavigateRegulation: (regulationId: number) => void;
  onOpenQuickGlossary?: () => void;
  onNotify?: (message: string) => void;
  onOpenBankPutusan?: (decisionId?: number) => void;
}

type RightTab = "diff" | "relations" | "chronology" | "pdf" | "notes" | "ref";

const BASE_RIGHT_TABS: { id: RightTab; label: string }[] = [
  { id: "diff", label: "Diff" },
  { id: "relations", label: "Terkait" },
  { id: "chronology", label: "Kronologi" },
  { id: "pdf", label: "PDF" },
  { id: "notes", label: "Catatan" },
];

const SPLIT_MIN_PERCENT = 25;
const SPLIT_MAX_PERCENT = 75;

function clampPercent(value: number): number {
  return Math.min(SPLIT_MAX_PERCENT, Math.max(SPLIT_MIN_PERCENT, value));
}

export function LegalReader({
  regulationId,
  highlightArticleId,
  onBack,
  onNavigateRegulation,
  onOpenQuickGlossary,
  onNotify,
  onOpenBankPutusan,
}: LegalReaderProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  const [regulation, setRegulation] = useState<Regulation | null | undefined>(
    undefined,
  );
  const [articles, setArticles] = useState<Article[]>([]);
  const [amendments, setAmendments] = useState<ArticleAmendment[]>([]);
  const [relations, setRelations] = useState<RegulationRelation[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationDetail[]>([]);
  const [folders, setFolders] = useState<CourseFolder[]>([]);
  const [memberFolderIds, setMemberFolderIds] = useState<number[]>([]);
  const [allRegulations, setAllRegulations] = useState<Regulation[]>([]);
  const [allRelations, setAllRelations] = useState<RegulationRelationFull[]>([]);
  const [relatedDecisions, setRelatedDecisions] = useState<DecisionWithLinks[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const [outlineOpen, setOutlineOpen] = useState(true);
  const [splitOpen, setSplitOpen] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>("relations");
  const [selectedAmendmentId, setSelectedAmendmentId] = useState<number | null>(
    null,
  );
  const [linkArticle, setLinkArticle] = useState<Article | null>(null);
  const [expandedExplanations, setExpandedExplanations] = useState<Set<number>>(
    new Set(),
  );
  const [activeOutlineId, setActiveOutlineId] = useState<number | null>(null);
  const [leftPercent, setLeftPercent] = useState(55);
  const [dragging, setDragging] = useState(false);

  // State fitur Sesi 5: sitasi, highlight, catatan, folder, & parse PDF.
  const [copyMenuArticleId, setCopyMenuArticleId] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [highlightMenuArticleId, setHighlightMenuArticleId] = useState<number | null>(null);
  const [focusedNoteArticleId, setFocusedNoteArticleId] = useState<number | null>(null);
  const [draftNoteQuote, setDraftNoteQuote] = useState("");
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [parseOpen, setParseOpen] = useState(false);

  // Cek Status Online: detail & hasil pencarian dari portal JDIH (backend Rust).
  const [statusChecking, setStatusChecking] = useState(false);
  const [statusDetail, setStatusDetail] = useState<OnlineRegulationDetail | null>(null);
  const [statusError, setStatusError] = useState<{
    message: string;
    fallbackUrl: string | null;
  } | null>(null);
  const [onlinePreviewOpen, setOnlinePreviewOpen] = useState(false);

  // Fitur Sesi 9: rujukan pasal, kronologi, & ringkasan putusan.
  const [focusedArticleId, setFocusedArticleId] = useState<number | null>(null);
  const [splitRefArticleId, setSplitRefArticleId] = useState<number | null>(null);
  const [summaryDecisions, setSummaryDecisions] = useState<DecisionWithLinks[] | null>(
    null,
  );

  const handleCheckOnlineStatus = async () => {
    if (!regulation) return;
    setStatusChecking(true);
    setStatusError(null);
    setStatusDetail(null);
    try {
      if (regulation.source_url) {
        const detail = await fetchRegulationDetailOnline(
          regulation.source_provider ?? "bpk",
          regulation.source_url,
        );
        setStatusDetail(detail);
        setOnlinePreviewOpen(true);
        return;
      }
      // Tanpa source_url: cari otomatis berdasarkan jenis/nomor/tahun.
      const found = await searchRegulationsOnline({
        provider: "bpk",
        keywords: regulation.title,
        jenis: null,
        tahun: String(regulation.year),
        nomor: regulation.number || null,
      });
      const exact = found.find(
        (item) =>
          item.year === regulation.year &&
          item.number.replace(/\D/g, "") === regulation.number.replace(/\D/g, ""),
      );
      if (!exact) {
        setStatusError({
          message:
            "Peraturan ini belum tertaut sumber online dan pencarian otomatis tidak menemukan kecocokan. Buka portal JDIH lewat tombol di bawah untuk mencarinya manual.",
          fallbackUrl: `https://peraturan.bpk.go.id/Search?keywords=${encodeURIComponent(regulation.title)}`,
        });
        return;
      }
      const detail = await fetchRegulationDetailOnline(
        exact.source_provider,
        exact.source_url,
      );
      setStatusDetail(detail);
      setOnlinePreviewOpen(true);
    } catch (error) {
      setStatusError(describeOnlineError(error));
    } finally {
      setStatusChecking(false);
    }
  };

  const splitContainerRef = useRef<HTMLDivElement>(null);

  const notify = (message: string) => {
    onNotify?.(message);
  };

  // Muat data peraturan (reload saat regulationId atau reloadKey berubah).
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getRegulation(regulationId),
      listArticles(regulationId),
      getAmendmentsForRegulation(regulationId),
      getRelationsForRegulation(regulationId),
      listAnnotationsForRegulation(regulationId),
      listCourseFolders(),
      getFolderIdsForRegulation(regulationId),
      listRegulations(),
      listAllRegulationRelations(),
      getDecisionsForRegulation(regulationId),
    ])
      .then(([reg, arts, amd, rel, anns, flds, fIds, allRegs, allRels, decisions]) => {
        if (cancelled) return;
        setRegulation(reg);
        setArticles(arts);
        setAmendments(amd);
        setRelations(rel);
        setAnnotations(anns);
        setFolders(flds);
        setMemberFolderIds(fIds);
        setAllRegulations(allRegs);
        setAllRelations(allRels);
        setRelatedDecisions(decisions);
      })
      .catch(() => {
        if (!cancelled) setRegulation(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [regulationId, reloadKey]);

  // Navigasi dari Command Palette: gulir + sorot pasal target.
  useEffect(() => {
    if (highlightArticleId === null) return;
    const timer = window.setTimeout(() => {
      document
        .getElementById(`blaw-article-${highlightArticleId}`)
        ?.scrollIntoView({ behavior: "auto", block: "center" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [highlightArticleId, articles, regulationId]);

  // Saat berpindah peraturan, bersihkan state rujukan/kronologi/putusan lama.
  useEffect(() => {
    setFocusedArticleId(null);
    setSplitRefArticleId(null);
    setSummaryDecisions(null);
    setOnlinePreviewOpen(false);
    setStatusDetail(null);
    setExpandedExplanations(new Set());
  }, [regulationId]);

  const amendmentsByOldArticle = useMemo(
    () => new Map(amendments.map((amendment) => [amendment.old_article_id, amendment])),
    [amendments],
  );
  const annotationsByArticle = useMemo(() => {
    const map = new Map<number, AnnotationDetail[]>();
    for (const item of annotations) {
      const list = map.get(item.article_id) ?? [];
      list.push(item);
      map.set(item.article_id, list);
    }
    return map;
  }, [annotations]);
  const decisionsByArticle = useMemo(() => {
    const map = new Map<number, DecisionWithLinks[]>();
    for (const decision of relatedDecisions) {
      for (const link of decision.links) {
        if (link.article_id === null) continue;
        const list = map.get(link.article_id) ?? [];
        if (!list.some((item) => item.id === decision.id)) {
          list.push(decision);
        }
        map.set(link.article_id, list);
      }
    }
    return map;
  }, [relatedDecisions]);
  const amendedByTitles = useMemo(
    () =>
      relations
        .filter((rel) => rel.relation_type === "diubah_oleh" && rel.target_title)
        .map((rel) => rel.target_title as string),
    [relations],
  );
  const selectedAmendment =
    amendments.find((amendment) => amendment.id === selectedAmendmentId) ?? null;

  const openDiff = (amendmentId: number) => {
    setSelectedAmendmentId(amendmentId);
    setRightTab("diff");
    setSplitOpen(true);
  };

  const handleCopyCitation = async (article: Article, mode: CopyCitationMode) => {
    if (!regulation) return;
    const text = buildArticleCopyText(mode, regulation, article, {
      amendedBy: amendedByTitles,
    });
    try {
      await navigator.clipboard.writeText(text);
      const key = `${article.id}-${mode}`;
      setCopiedKey(key);
      setCopyMenuArticleId(null);
      const optionLabel =
        COPY_CITATION_OPTIONS.find((item) => item.id === mode)?.label ?? "Teks";
      notify(`Disalin: ${optionLabel} (${article.article_number})`);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      notify("Gagal mengakses clipboard sistem.");
    }
  };

  const handleQuickHighlight = async (article: Article, colorId: string) => {
    const selectedText = window.getSelection()?.toString().trim() ?? "";
    const quoteText =
      selectedText.length > 0
        ? selectedText.slice(0, 500)
        : article.content.slice(0, 180);
    try {
      await createAnnotation({
        article_id: article.id,
        quote: quoteText,
        note: null,
        color: colorId,
      });
      setHighlightMenuArticleId(null);
      setReloadKey((key) => key + 1);
      const label = getHighlightColor(colorId).label;
      notify(`Pasal ditandai highlight ${label}.`);
    } catch (error) {
      notify(`Gagal menandai highlight: ${String(error)}`);
    }
  };

  const openNotesForArticle = (article: Article) => {
    const selectedText = window.getSelection()?.toString().trim() ?? "";
    setFocusedNoteArticleId(article.id);
    if (selectedText) setDraftNoteQuote(selectedText.slice(0, 500));
    setRightTab("notes");
    setSplitOpen(true);
  };

  const toggleFolderMembership = async (folder: CourseFolder) => {
    const exists = memberFolderIds.includes(folder.id);
    try {
      if (exists) {
        await removeRegulationFromFolder(folder.id, regulationId);
        setMemberFolderIds((prev) => prev.filter((id) => id !== folder.id));
        notify(`Dikeluarkan dari folder "${folder.name}".`);
      } else {
        await addRegulationToFolder(folder.id, regulationId);
        setMemberFolderIds((prev) => [...prev, folder.id]);
        notify(`Ditambahkan ke folder "${folder.name}".`);
      }
    } catch (error) {
      notify(`Gagal memperbarui folder: ${String(error)}`);
    }
  };

  const toggleExplanation = (articleId: number) => {
    setExpandedExplanations((previous) => {
      const next = new Set(previous);
      if (next.has(articleId)) {
        next.delete(articleId);
      } else {
        next.add(articleId);
      }
      return next;
    });
  };

  const scrollToArticle = (articleId: number) => {
    setActiveOutlineId(articleId);
    document
      .getElementById(`blaw-article-${articleId}`)
      ?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
  };

  /** Klik rujukan pasal: gulir & sorot pasal tujuan (opsional setelah layout split). */
  const handleRefJump = (articleId: number) => {
    setActiveOutlineId(articleId);
    setFocusedArticleId(articleId);
    window.setTimeout(() => {
      document
        .getElementById(`blaw-article-${articleId}`)
        ?.scrollIntoView({
          behavior: reduceMotion ? "auto" : "smooth",
          block: "start",
        });
    }, 60);
  };

  /** Buka pratinjau pasal rujukan pada panel Split-View. */
  const openRefInSplit = (articleId: number) => {
    setSplitRefArticleId(articleId);
    setRightTab("ref");
    setSplitOpen(true);
  };

  const openChronology = () => {
    setRightTab("chronology");
    setSplitOpen(true);
  };

  const openDecisionSummary = (items: DecisionWithLinks[]) => {
    setSummaryDecisions(items);
  };

  const scrollToRelations = () => {
    document
      .getElementById("blaw-relations")
      ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  };

  // Drag handle split-view (pointer capture + clamp 25%–75%).
  const handleSplitPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const container = splitContainerRef.current;
    if (!container) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const rect = container.getBoundingClientRect();
    setDragging(true);
    const onMove = (moveEvent: PointerEvent) => {
      const percent = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setLeftPercent(clampPercent(percent));
    };
    const onUp = (upEvent: PointerEvent) => {
      setDragging(false);
      if (handle.hasPointerCapture(upEvent.pointerId)) {
        handle.releasePointerCapture(upEvent.pointerId);
      }
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setLeftPercent((percent) => clampPercent(percent - 2));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setLeftPercent((percent) => clampPercent(percent + 2));
    }
  };

  if (loading) {
    return (
      <div className="p-6 text-sm text-slate-500">Memuat peraturan…</div>
    );
  }
  if (!regulation) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <p className="text-sm text-rose-500">Peraturan tidak ditemukan.</p>
        <button
          type="button"
          onClick={onBack}
          className="flex w-fit items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <ChevronLeft className="h-4 w-4" /> Kembali ke daftar
        </button>
      </div>
    );
  }

  const metaParts = [
    regulation.ln_info,
    regulation.tln_info,
    regulation.enacted_date ? `Diundangkan ${regulation.enacted_date}` : null,
  ].filter(Boolean);

  const relationsList = (
    <RelationsList relations={relations} onNavigate={onNavigateRegulation} />
  );
  const rightTabs: { id: RightTab; label: string }[] =
    splitRefArticleId !== null
      ? [...BASE_RIGHT_TABS, { id: "ref", label: "Rujukan" }]
      : BASE_RIGHT_TABS;
  const splitRefArticle =
    splitRefArticleId !== null
      ? articles.find((article) => article.id === splitRefArticleId) ?? null
      : null;

  return (
    <div className={`flex h-full min-w-0 ${dragging ? "select-none" : ""}`}>
      {/* Outline BAB / Pasal */}
      <AnimatePresence initial={false}>
        {outlineOpen && (
          <motion.aside
            initial={reduceMotion ? undefined : { width: 0, opacity: 0 }}
            animate={{ width: "14rem", opacity: 1 }}
            exit={reduceMotion ? undefined : { width: 0, opacity: 0 }}
            transition={springTransition}
            className="shrink-0 overflow-hidden border-r border-slate-200/70 dark:border-slate-800"
          >
            <div className="h-full w-56 overflow-y-auto p-3">
              <p className="mb-2 px-2 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                Outline
              </p>
              <button
                type="button"
                onClick={scrollToRelations}
                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60"
              >
                <ListTree className="h-3.5 w-3.5 shrink-0" />
                Relasi Peraturan
              </button>
              <button
                type="button"
                onClick={openChronology}
                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60"
              >
                <History className="h-3.5 w-3.5 shrink-0" />
                Kronologi &amp; Relasi
              </button>
              <nav className="flex flex-col gap-0.5">
                {articles.length === 0 && (
                  <p className="px-2 py-1 text-xs text-slate-400">
                    Belum ada pasal.
                  </p>
                )}
                {articles.map((article) => (
                  <button
                    key={article.id}
                    type="button"
                    onClick={() => scrollToArticle(article.id)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                      activeOutlineId === article.id
                        ? "bg-primary/10 font-semibold text-primary"
                        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60"
                    }`}
                  >
                    <span className="truncate">{article.article_number}</span>
                    {article.status === "Terdampak Putusan MK" && (
                      <span
                        className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500"
                        title="Terdampak Putusan MK"
                      />
                    )}
                  </button>
                ))}
              </nav>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Konten baca + split-view */}
      <div ref={splitContainerRef} className="flex h-full min-w-0 flex-1">
        <section
          className="h-full min-w-0 overflow-y-auto"
          style={splitOpen ? { width: `${leftPercent}%` } : undefined}
        >
          {/* Header pembaca */}
          <div className="sticky top-0 z-10 border-b border-slate-200/70 bg-surface/95 px-5 py-4 backdrop-blur dark:border-slate-800 dark:bg-dark-surface/95">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={onBack}
                  className="mb-1.5 flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Kembali ke daftar
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <h1
                    className="font-bold"
                    style={{
                      fontSize: "calc(1.25rem * var(--reader-font-scale))",
                    }}
                  >
                    {regulation.title}
                  </h1>
                  <StatusBadge status={regulation.status} />
                  {relatedDecisions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openDecisionSummary(relatedDecisions)}
                      title="Lihat ringkasan putusan terkait peraturan ini"
                      className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[0.65rem] font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 dark:text-violet-300"
                    >
                      <Scale className="h-3 w-3" />
                      {relatedDecisions.length} putusan terkait
                    </button>
                  )}
                </div>
                {metaParts.length > 0 && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {metaParts.join(" · ")}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={statusChecking}
                  onClick={() => void handleCheckOnlineStatus()}
                  title={
                    regulation.source_url
                      ? "Cek status & metadata terbaru di portal JDIH"
                      : "Cari otomatis di JDIH BPK berdasarkan jenis, nomor, dan tahun"
                  }
                >
                  <RefreshCw className={statusChecking ? "animate-spin" : undefined} />
                  {statusChecking ? "Mengecek…" : "Cek Status Online"}
                </Button>

                {regulation.local_pdf_path && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setParseOpen(true)}
                    title="Ekstrak & parse teks PDF menjadi daftar pasal"
                  >
                    <Sparkles /> Parse PDF
                  </Button>
                )}

                {/* Masukkan ke Folder Mata Kuliah */}
                <div className="relative">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setFolderMenuOpen((open) => !open)}
                    title="Masukkan ke Folder Mata Kuliah"
                    aria-label="Masukkan ke Folder Mata Kuliah"
                    className={
                      memberFolderIds.length > 0
                        ? "bg-primary/10 text-primary"
                        : undefined
                    }
                  >
                    <FolderPlus />
                  </Button>
                  {folderMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => setFolderMenuOpen(false)}
                      />
                      <div className="absolute top-full right-0 z-40 mt-1.5 w-60 rounded-xl border border-slate-200 bg-card p-2 shadow-xl dark:border-slate-700 dark:bg-dark-card">
                        <p className="px-2 py-1 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                          Folder Mata Kuliah
                        </p>
                        {folders.length === 0 ? (
                          <p className="px-2 py-2 text-xs text-slate-500">
                            Belum ada folder. Buat dulu di menu Folder Mata Kuliah.
                          </p>
                        ) : (
                          <ul className="flex flex-col gap-0.5">
                            {folders.map((folder) => {
                              const checked = memberFolderIds.includes(folder.id);
                              return (
                                <li key={folder.id}>
                                  <button
                                    type="button"
                                    onClick={() => void toggleFolderMembership(folder)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <span
                                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                                      style={{
                                        backgroundColor: folder.color ?? "#2563EB",
                                      }}
                                    />
                                    <span className="min-w-0 flex-1 truncate">
                                      {folder.name}
                                    </span>
                                    {checked && (
                                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    )}
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {onOpenQuickGlossary && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={onOpenQuickGlossary}
                    title="Kamus Hukum Cepat (Ctrl+Shift+K)"
                    aria-label="Kamus Hukum Cepat"
                  >
                    <ScrollText />
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={openChronology}
                  title="Kronologi Perubahan & Pohon Relasi"
                  aria-label="Kronologi Perubahan & Pohon Relasi"
                  className={rightTab === "chronology" && splitOpen ? "bg-primary/10 text-primary" : undefined}
                >
                  <History />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setOutlineOpen((open) => !open)}
                  title={outlineOpen ? "Sembunyikan outline" : "Tampilkan outline"}
                  aria-label={outlineOpen ? "Sembunyikan outline" : "Tampilkan outline"}
                >
                  <ListTree />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setSplitOpen((open) => !open)}
                  title={splitOpen ? "Tutup Split-View" : "Buka Split-View"}
                  aria-label={splitOpen ? "Tutup Split-View" : "Buka Split-View"}
                  className={splitOpen ? "bg-primary/10 text-primary" : undefined}
                >
                  <PanelRight />
                </Button>
              </div>
            </div>
          </div>

          {/* Daftar pasal */}
          <div className="flex flex-col gap-3 px-5 py-4">
            {articles.length === 0 && (
              <p className="text-sm text-slate-500">
                Belum ada pasal yang tercatat untuk peraturan ini.
              </p>
            )}
            {articles.map((article) => {
              const amendment = amendmentsByOldArticle.get(article.id);
              const articleAnnotations = annotationsByArticle.get(article.id) ?? [];
              const articleDecisions = decisionsByArticle.get(article.id) ?? [];
              const isHighlighted =
                article.id === highlightArticleId || article.id === focusedArticleId;
              const explanationOpen = expandedExplanations.has(article.id);
              const primaryColor = articleAnnotations[0]?.color;
              const tintClass = primaryColor
                ? `border-l-4 ${getHighlightColor(primaryColor).cardTintClass}`
                : "border-slate-200/70 bg-card dark:border-slate-800 dark:bg-dark-card";
              return (
                <article
                  key={article.id}
                  id={`blaw-article-${article.id}`}
                  className={`rounded-2xl border p-5 shadow-sm transition-colors ${
                    isHighlighted
                      ? "border-primary/60 bg-primary/5 ring-1 ring-primary/30"
                      : tintClass
                  }`}
                >
                  {(article.chapter || article.section) && (
                    <p className="mb-1 text-[0.68rem] font-medium text-slate-400">
                      {[article.chapter, article.section].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <h2
                      className="font-semibold"
                      style={{
                        fontSize: "calc(1rem * var(--reader-font-scale))",
                      }}
                    >
                      {article.article_number}
                    </h2>
                    <StatusBadge status={article.status} />
                    {articleDecisions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openDecisionSummary(articleDecisions)}
                        title="Lihat Ratio Decidendi & Amar Putusan terkait pasal ini"
                        className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[0.65rem] font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 dark:text-violet-300"
                      >
                        <Scale className="h-3 w-3" />
                        {articleDecisions.length} putusan terkait
                      </button>
                    )}
                    {articleAnnotations.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openNotesForArticle(article)}
                        className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.65rem] font-semibold text-primary hover:underline"
                      >
                        {articleAnnotations.length} catatan/sorotan
                      </button>
                    )}
                  </div>
                  <p
                    className="whitespace-pre-line leading-relaxed text-slate-700 dark:text-slate-300"
                    style={{
                      fontSize: "calc(1rem * var(--reader-font-scale))",
                    }}
                  >
                    <ArticleRefText
                      text={article.content}
                      articles={articles}
                      onJumpToArticle={handleRefJump}
                      onOpenSplitArticle={openRefInSplit}
                    />
                  </p>

                  {article.explanation && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => toggleExplanation(article.id)}
                        aria-expanded={explanationOpen}
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-slate-700 dark:hover:text-slate-300"
                      >
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            explanationOpen ? "rotate-180" : ""
                          }`}
                        />
                        Penjelasan
                      </button>
                      <AnimatePresence initial={false}>
                        {explanationOpen && (
                          <motion.div
                            initial={reduceMotion ? undefined : { height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={reduceMotion ? undefined : { height: 0, opacity: 0 }}
                            transition={springTransition}
                            className="overflow-hidden"
                          >
                            <p className="pt-2 text-xs italic leading-relaxed text-slate-500 dark:text-slate-400">
                              <ArticleRefText
                                text={article.explanation}
                                articles={articles}
                                onJumpToArticle={handleRefJump}
                                onOpenSplitArticle={openRefInSplit}
                              />
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {/* Menu 1-klik Salin Sitasi */}
                    <div className="relative">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setCopyMenuArticleId((current) =>
                            current === article.id ? null : article.id,
                          )
                        }
                      >
                        {copiedKey?.startsWith(`${article.id}-`) ? (
                          <>
                            <Check className="text-emerald-500" /> Tersalin
                          </>
                        ) : (
                          <>
                            <Clipboard /> Salin <ChevronDown className="h-3 w-3" />
                          </>
                        )}
                      </Button>
                      {copyMenuArticleId === article.id && (
                        <>
                          <div
                            className="fixed inset-0 z-30"
                            onClick={() => setCopyMenuArticleId(null)}
                          />
                          <div className="absolute bottom-full left-0 z-40 mb-1.5 w-64 rounded-xl border border-slate-200 bg-card p-1.5 shadow-xl dark:border-slate-700 dark:bg-dark-card">
                            {COPY_CITATION_OPTIONS.map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                onClick={() => void handleCopyCitation(article, option.id)}
                                className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-primary/10"
                              >
                                <span className="text-xs font-semibold">
                                  {option.label}
                                </span>
                                <span className="text-[0.65rem] text-slate-500 dark:text-slate-400">
                                  {option.description}
                                </span>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Highlight multi-warna & catatan */}
                    <div className="relative">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setHighlightMenuArticleId((current) =>
                            current === article.id ? null : article.id,
                          )
                        }
                      >
                        <Highlighter /> Highlight
                      </Button>
                      {highlightMenuArticleId === article.id && (
                        <>
                          <div
                            className="fixed inset-0 z-30"
                            onClick={() => setHighlightMenuArticleId(null)}
                          />
                          <div className="absolute bottom-full left-0 z-40 mb-1.5 flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-card p-2.5 shadow-xl dark:border-slate-700 dark:bg-dark-card">
                            <span className="text-[0.65rem] text-slate-500">
                              Pilih warna (blok teks pasal dulu bila perlu):
                            </span>
                            <div className="flex items-center gap-1.5">
                              {HIGHLIGHT_COLORS.map((swatch) => (
                                <button
                                  key={swatch.id}
                                  type="button"
                                  onClick={() =>
                                    void handleQuickHighlight(article, swatch.id)
                                  }
                                  title={`Sorot ${swatch.label}`}
                                  className="flex items-center gap-1 rounded-full border border-slate-200 px-2 py-0.5 text-[0.65rem] font-medium transition-colors hover:border-primary dark:border-slate-700"
                                >
                                  <span
                                    className={`h-2.5 w-2.5 rounded-full ${swatch.swatchClass}`}
                                  />
                                  {swatch.label}
                                </button>
                              ))}
                            </div>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setHighlightMenuArticleId(null);
                                openNotesForArticle(article);
                              }}
                            >
                              + Tambah catatan Markdown
                            </Button>
                          </div>
                        </>
                      )}
                    </div>

                    {amendment && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openDiff(amendment.id)}
                      >
                        <GitCompare /> Buka Diff
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setLinkArticle(article)}
                    >
                      <Link /> Tautkan Perubahan
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Relasi peraturan */}
          <section id="blaw-relations" className="px-5 pb-6">
            <h2 className="mb-2 text-sm font-semibold">Relasi Peraturan</h2>
            {relationsList}
          </section>
        </section>

        {/* Split-view: handle + panel kanan */}
        <AnimatePresence initial={false}>
          {splitOpen && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Geser lebar panel baca"
                aria-valuenow={Math.round(leftPercent)}
                aria-valuemin={SPLIT_MIN_PERCENT}
                aria-valuemax={SPLIT_MAX_PERCENT}
                tabIndex={0}
                onPointerDown={handleSplitPointerDown}
                onKeyDown={handleSplitKeyDown}
                className="w-1.5 shrink-0 cursor-col-resize bg-slate-200 transition-colors hover:bg-primary/50 focus-visible:bg-primary focus-visible:outline-none dark:bg-slate-700"
              />
              <motion.section
                initial={reduceMotion ? undefined : { opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduceMotion ? undefined : { opacity: 0, x: 16 }}
                transition={springTransition}
                className="h-full min-w-0 flex-1 overflow-y-auto border-l border-slate-200/70 dark:border-slate-800"
              >
                <div
                  className="sticky top-0 z-10 flex gap-1 overflow-x-auto border-b border-slate-200/70 bg-surface/95 p-2 backdrop-blur dark:border-slate-800 dark:bg-dark-surface/95"
                  role="tablist"
                  aria-label="Panel kanan"
                >
                  {rightTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={rightTab === tab.id}
                      onClick={() => setRightTab(tab.id)}
                      className="relative shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      {rightTab === tab.id && (
                        <motion.span
                          layoutId="reader-right-tab-indicator"
                          transition={springTransition}
                          className="absolute inset-0 rounded-lg bg-primary/10"
                        />
                      )}
                      <span className="relative">{tab.label}</span>
                    </button>
                  ))}
                </div>
                <div className="p-4">
                  {rightTab === "diff" &&
                    (selectedAmendment ? (
                      <DiffViewer
                        amendment={selectedAmendment}
                        onOpenAmendingRegulation={onNavigateRegulation}
                      />
                    ) : (
                      <AmendmentPicker
                        amendments={amendments}
                        onPick={openDiff}
                      />
                    ))}
                  {rightTab === "relations" && relationsList}
                  {rightTab === "chronology" && (
                    <ChronologyRelationsPanel
                      regulation={regulation}
                      relations={relations}
                      allRelations={allRelations}
                      amendments={amendments}
                      allRegulations={allRegulations}
                      onNavigateRegulation={onNavigateRegulation}
                      onOpenDiff={openDiff}
                    />
                  )}
                  {rightTab === "pdf" && (
                    <PdfPanel
                      regulation={regulation}
                      onDownloaded={() => setReloadKey((key) => key + 1)}
                    />
                  )}
                  {rightTab === "notes" && (
                    <NotesPanel
                      articles={articles}
                      annotations={annotations}
                      focusedArticleId={focusedNoteArticleId}
                      draftQuote={draftNoteQuote}
                      onClearDraftQuote={() => setDraftNoteQuote("")}
                      onJumpToArticle={scrollToArticle}
                      onChanged={() => setReloadKey((key) => key + 1)}
                      onNotify={notify}
                    />
                  )}
                  {rightTab === "ref" && (
                    <div className="flex flex-col gap-3">
                      {splitRefArticle ? (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold">
                              {splitRefArticle.article_number}
                            </span>
                            <StatusBadge status={splitRefArticle.status} />
                          </div>
                          <p
                            className="leading-relaxed whitespace-pre-line text-slate-700 dark:text-slate-300"
                            style={{
                              fontSize: "calc(0.95rem * var(--reader-font-scale))",
                            }}
                          >
                            {splitRefArticle.content}
                          </p>
                          {splitRefArticle.explanation && (
                            <p className="rounded-xl border border-slate-200/70 bg-card p-3 text-xs leading-relaxed text-slate-500 italic dark:border-slate-800 dark:bg-dark-card dark:text-slate-400">
                              {splitRefArticle.explanation}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            <Button
                              size="sm"
                              onClick={() => handleRefJump(splitRefArticle.id)}
                            >
                              Lompat ke Pasal
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSplitRefArticleId(null);
                                setRightTab("relations");
                              }}
                            >
                              Tutup Rujukan
                            </Button>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Pasal rujukan tidak ditemukan pada peraturan ini.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </motion.section>
            </>
          )}
        </AnimatePresence>
      </div>

      {/* Dialog Tautkan Perubahan */}
      <LinkAmendmentDialog
        article={linkArticle}
        oldRegulationTitle={regulation.title}
        onClose={() => setLinkArticle(null)}
        onLinked={() => setReloadKey((key) => key + 1)}
      />

      {/* Dialog Import & Parse PDF ke Pasal */}
      <PdfParseDialog
        open={parseOpen}
        filePath={regulation.local_pdf_path}
        fileName={regulation.local_pdf_path?.split(/[\\/]/).pop()}
        regulations={allRegulations}
        defaultRegulationId={regulation.id}
        onClose={() => setParseOpen(false)}
        onSaved={(message) => {
          notify(message);
          setReloadKey((key) => key + 1);
        }}
      />

      {/* Hasil / Dialog Pratinjau Cek Status Online */}
      {statusDetail && (
        <OnlineRegulationPreviewDialogLazy
          open={onlinePreviewOpen}
          sourceUrl={statusDetail.source_url}
          provider={statusDetail.source_provider}
          fallbackTitle={statusDetail.title}
          onClose={() => {
            setOnlinePreviewOpen(false);
            setStatusDetail(null);
          }}
          onOpenLocalRegulation={(id) => {
            setOnlinePreviewOpen(false);
            setStatusDetail(null);
            onNavigateRegulation(id);
          }}
          onNotify={(message) => {
            notify(message);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
      {statusError && (
        <div className="fixed bottom-6 left-1/2 z-[90] w-[min(92vw,30rem)] -translate-x-1/2 rounded-xl border border-amber-300/60 bg-amber-50/95 p-3 text-xs shadow-xl dark:border-amber-500/40 dark:bg-amber-950/90">
          <p className="leading-relaxed text-amber-800 dark:text-amber-200">
            {statusError.message}
          </p>
          {statusError.fallbackUrl && (
            <button
              type="button"
              onClick={() =>
                void openUrl(statusError.fallbackUrl as string).catch(
                  () => undefined,
                )
              }
              className="mt-1.5 font-semibold text-primary hover:underline"
            >
              Buka di Browser →
            </button>
          )}
          <button
            type="button"
            onClick={() => setStatusError(null)}
            className="mt-1.5 ml-3 text-slate-400 hover:text-slate-600"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Ringkasan Putusan terkait pasal / peraturan */}
      <DecisionSummaryDialog
        open={summaryDecisions !== null}
        decisions={summaryDecisions ?? []}
        onClose={() => setSummaryDecisions(null)}
        onOpenRegulation={(id) => {
          setSummaryDecisions(null);
          onNavigateRegulation(id);
        }}
        onOpenArticle={(id) => {
          setSummaryDecisions(null);
          handleRefJump(id);
        }}
        onOpenBankPutusan={(decisionId) => {
          setSummaryDecisions(null);
          onOpenBankPutusan?.(decisionId);
        }}
      />
    </div>
  );
}

// Panel PDF pada split-view: tampilkan viewer bila file sudah ada,
// tawarkan unduhan bila regulation punya pdf_url.
function PdfPanel({
  regulation,
  onDownloaded,
}: {
  regulation: Regulation;
  onDownloaded: () => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<PdfDownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openPath, setOpenPath] = useState<string | null>(
    regulation.local_pdf_path,
  );

  useEffect(() => {
    setOpenPath(regulation.local_pdf_path);
  }, [regulation.local_pdf_path]);

  useEffect(() => {
    if (!downloading) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onDownloadProgress(setProgress).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [downloading]);

  const handleDownload = async () => {
    if (!regulation.pdf_url) return;
    setError(null);
    setDownloading(true);
    try {
      const result = await downloadPdf(
        regulation.pdf_url,
        deriveFileNameFromUrl(regulation.pdf_url),
      );
      await updateRegulationPdf(regulation.id, {
        pdf_url: regulation.pdf_url,
        local_pdf_path: result.local_pdf_path,
        pdf_size_bytes: result.pdf_size_bytes,
      });
      setOpenPath(result.local_pdf_path);
      onDownloaded();
    } catch (downloadError) {
      setError(String(downloadError));
    } finally {
      setDownloading(false);
    }
  };

  if (openPath) {
    return (
      <div className="h-[36rem] min-w-0 overflow-hidden rounded-xl border border-slate-200/70 dark:border-slate-800">
        <Suspense
          fallback={
            <div className="p-4 text-sm text-slate-500">Memuat viewer PDF…</div>
          }
        >
          <PdfViewerLazy filePath={openPath} title={regulation.title} />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-dashed border-slate-300 p-4 dark:border-slate-700">
      <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        Naskah PDF peraturan belum diunduh ke BlawData/pdfs/. Unduh di sini,
        atau gunakan halaman PDF Vault untuk URL dan impor lainnya.
      </p>
      {regulation.pdf_url ? (
        <Button
          size="sm"
          onClick={() => void handleDownload()}
          disabled={downloading}
        >
          <Download /> {downloading ? "Mengunduh…" : "Unduh PDF"}
        </Button>
      ) : (
        <p className="text-xs text-slate-400">
          URL PDF tidak tercatat untuk peraturan ini. Tambahkan lewat PDF Vault.
        </p>
      )}
      {downloading && progress && (
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className={`h-full rounded-full bg-primary ${
              progress.total_bytes ? "" : "animate-pulse"
            }`}
            style={{
              width: progress.total_bytes
                ? `${Math.min(100, (progress.received_bytes / progress.total_bytes) * 100)}%`
                : "40%",
            }}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs font-medium text-rose-500">
          {error}
        </p>
      )}
    </div>
  );
}

function RelationsList({
  relations,
  onNavigate,
}: {
  relations: RegulationRelation[];
  onNavigate: (regulationId: number) => void;
}) {
  if (relations.length === 0) {
    return (
      <p className="text-xs text-slate-500">
        Belum ada relasi tercatat untuk peraturan ini.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {relations.map((relation) => (
        <li
          key={relation.id}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/70 bg-card p-3 text-xs dark:border-slate-800 dark:bg-dark-card"
        >
          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">
            {relationLabel(relation.relation_type)}
          </span>
          <button
            type="button"
            onClick={() => onNavigate(relation.target_regulation_id)}
            className="font-medium text-slate-700 transition-colors hover:text-primary hover:underline dark:text-slate-200"
          >
            {relation.target_title}
          </button>
          {relation.notes && (
            <span className="text-slate-400">— {relation.notes}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function AmendmentPicker({
  amendments,
  onPick,
}: {
  amendments: ArticleAmendment[];
  onPick: (amendmentId: number) => void;
}) {
  if (amendments.length === 0) {
    return (
      <p className="text-xs leading-relaxed text-slate-500">
        Belum ada perubahan tertaut untuk peraturan ini. Gunakan tombol
        "Tautkan Perubahan" pada pasal di panel kiri untuk membuat tautan baru.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-slate-500">Pilih perubahan untuk dilihat diff-nya:</p>
      {amendments.map((amendment) => (
        <button
          key={amendment.id}
          type="button"
          onClick={() => onPick(amendment.id)}
          className="rounded-xl border border-slate-200/70 bg-card p-3 text-left text-xs transition-colors hover:border-primary/40 dark:border-slate-800 dark:bg-dark-card"
        >
          <span className="font-semibold">
            {amendment.old_article_number} → {amendment.new_article_number}
          </span>
          <span className="mt-0.5 block text-slate-500 dark:text-slate-400">
            {amendment.amending_regulation_title}
          </span>
        </button>
      ))}
    </div>
  );
}
