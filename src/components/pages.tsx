import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowUpRight,
  Check,
  Database,
  FolderPlus,
  Globe,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  addRegulationToFolder,
  createCourseFolder,
  createGlossaryTerm,
  deleteCourseFolder,
  deleteGlossaryTerm,
  getArticle,
  getRegulationCardMeta,
  getRegulationFolderMap,
  listCourseFolders,
  listGlossary,
  listRegulations,
  listRegulationsInFolder,
  removeRegulationFromFolder,
  resetRegulationPdfByPath,
  updateCourseFolder,
  updateGlossaryTerm,
  type CourseFolder,
  type DbStatus,
  type GlossaryTerm,
  type Regulation,
  type RegulationCardMeta,
  type Selection,
} from "../lib/db";
import { deletePdfFile } from "../lib/pdf-storage";
import { formatBytes } from "../lib/pdf-utils";
import {
  FOLDER_COLOR_PRESETS,
  HIERARCHY_FILTER_OPTIONS,
  SORT_OPTIONS,
  STATUS_FILTER_OPTIONS,
  hierarchyIdOf,
  sortRegulations,
  type SortMode,
} from "../lib/legal";
import { LegalReader } from "./LegalReader";
import {
  OnlineRegulationPreviewDialogLazy,
  OnlineSearchViewLazy,
} from "./lazyOnline";
import { StatusBadge } from "./StatusBadge";

// ---------- Komponen bersama ----------

export function DbNotice({ dbStatus }: { dbStatus: DbStatus }) {
  if (dbStatus === "loading") {
    return (
      <div className="p-6 text-sm text-slate-500">
        Menyiapkan database lokal…
      </div>
    );
  }
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-md rounded-2xl border border-amber-300/50 bg-amber-50/70 p-5 text-center dark:border-amber-500/30 dark:bg-amber-500/10">
        <p className="text-sm font-semibold text-amber-700 dark:text-amber-400">
          Database lokal tidak tersedia
        </p>
        <p className="mt-1 text-xs leading-relaxed text-amber-800/80 dark:text-amber-300/80">
          Fitur ini memerlukan konteks Tauri dan file <code>BlawData/blaw.db</code>.
          Jalankan aplikasi dengan <code>npm run tauri dev</code> — pada preview
          browser biasa, data tidak dapat dimuat.
        </p>
      </div>
    </div>
  );
}

export function PlaceholderPage({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary dark:bg-accent/10 dark:text-accent">
        <Icon className="h-8 w-8" />
      </div>
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="max-w-md text-sm leading-relaxed text-slate-500 dark:text-slate-400">
        {description}
      </p>
    </div>
  );
}

// ---------- Perpustakaan UU ----------

interface PerpustakaanPageProps {
  dbStatus: DbStatus;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  onClearSelection: () => void;
  onOpenQuickGlossary?: () => void;
  onNotify?: (message: string) => void;
  onlineAutoQuery?: string | null;
  onConsumedOnlineAutoQuery?: () => void;
  onOpenBankPutusan?: (decisionId?: number) => void;
}

const SELECT_CLASS =
  "h-9 rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card";

const FIELD_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function PerpustakaanPage({
  dbStatus,
  selection,
  onSelect,
  onClearSelection,
  onOpenQuickGlossary,
  onNotify,
  onlineAutoQuery,
  onConsumedOnlineAutoQuery,
  onOpenBankPutusan,
}: PerpustakaanPageProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);
  const [regulations, setRegulations] = useState<Regulation[] | null>(null);
  const [cardMeta, setCardMeta] = useState<Record<number, RegulationCardMeta>>(
    {},
  );
  const [folders, setFolders] = useState<CourseFolder[]>([]);
  const [regFolderMap, setRegFolderMap] = useState<Record<number, number[]>>({});
  const [folderMenuRegId, setFolderMenuRegId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [hierarchyFilter, setHierarchyFilter] = useState("semua");
  const [statusFilter, setStatusFilter] = useState("semua");
  const [sortMode, setSortMode] = useState<SortMode>("hierarki");
  const [regulationId, setRegulationId] = useState<number | null>(null);
  const [highlightArticleId, setHighlightArticleId] = useState<number | null>(
    null,
  );
  const [libraryTab, setLibraryTab] = useState<"lokal" | "online">("lokal");
  const [onlinePreview, setOnlinePreview] = useState<{
    sourceUrl: string;
    provider: string;
    title: string;
  } | null>(null);

  const loadLibrary = useCallback(async () => {
    try {
      const [rows, meta, flds, map] = await Promise.all([
        listRegulations(),
        getRegulationCardMeta(),
        listCourseFolders(),
        getRegulationFolderMap(),
      ]);
      setRegulations(rows);
      setCardMeta(meta);
      setFolders(flds);
      setRegFolderMap(map);
      setLoadError(false);
    } catch {
      setLoadError(true);
      setRegulations([]);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void loadLibrary();
  }, [dbStatus, loadLibrary, selection]);

  // Sinkronkan selection (dari Command Palette / Catatan Kuliah / klik daftar) ke tampilan detail.
  useEffect(() => {
    if (
      !selection ||
      selection.kind === "glossary" ||
      selection.kind === "decision"
    ) {
      setRegulationId(null);
      setHighlightArticleId(null);
      return;
    }
    if (selection.kind === "regulation") {
      setRegulationId(selection.id);
      setHighlightArticleId(null);
      return;
    }
    let cancelled = false;
    getArticle(selection.id)
      .then((article) => {
        if (cancelled || !article) return;
        setRegulationId(article.regulation_id);
        setHighlightArticleId(article.id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [selection]);

  const toggleRegInFolder = async (regId: number, folder: CourseFolder) => {
    const current = regFolderMap[regId] ?? [];
    const exists = current.includes(folder.id);
    try {
      if (exists) {
        await removeRegulationFromFolder(folder.id, regId);
        setRegFolderMap((prev) => ({
          ...prev,
          [regId]: (prev[regId] ?? []).filter((id) => id !== folder.id),
        }));
        onNotify?.(`Dikeluarkan dari folder "${folder.name}".`);
      } else {
        await addRegulationToFolder(folder.id, regId);
        setRegFolderMap((prev) => ({
          ...prev,
          [regId]: [...(prev[regId] ?? []), folder.id],
        }));
        onNotify?.(`Ditambahkan ke folder "${folder.name}".`);
      }
    } catch (error) {
      onNotify?.(`Gagal memperbarui folder: ${String(error)}`);
    }
  };

  const visible = useMemo(() => {
    if (!regulations) return null;
    let list = regulations;
    if (hierarchyFilter !== "semua") {
      list = list.filter((regulation) => hierarchyIdOf(regulation) === hierarchyFilter);
    }
    if (statusFilter !== "semua") {
      list = list.filter((regulation) => regulation.status === statusFilter);
    }
    return sortRegulations(list, sortMode);
  }, [regulations, hierarchyFilter, statusFilter, sortMode]);

  if (dbStatus !== "ready") return <DbNotice dbStatus={dbStatus} />;
  if (loadError) {
    return (
      <div className="p-6 text-sm text-rose-500">
        Gagal memuat data peraturan dari database.
      </div>
    );
  }

  if (regulationId !== null) {
    return (
      <LegalReader
        regulationId={regulationId}
        highlightArticleId={highlightArticleId}
        onBack={onClearSelection}
        onNavigateRegulation={(id) => onSelect({ kind: "regulation", id })}
        onOpenQuickGlossary={onOpenQuickGlossary}
        onNotify={onNotify}
        onOpenBankPutusan={onOpenBankPutusan}
      />
    );
  }

  // Halaman Beranda: tampilkan ketika regulationId null dan libraryTab adalah "home"
  // atau saat inisialisasi aplikasi (regulationId masih null).
  if (libraryTab === "home") {
    return <HomePage
      dbStatus={dbStatus}
      onNotify={onNotify}
      onlineAutoQuery={onlineAutoQuery}
      onConsumedOnlineAutoQuery={onConsumedOnlineAutoQuery}
      onOpenBankPutusan={onOpenBankPutusan}
    />;
  }

  const filtersActive = hierarchyFilter !== "semua" || statusFilter !== "semua";
  const resetFilters = () => {
    setHierarchyFilter("semua");
    setStatusFilter("semua");
  };

  return (
    <div className="flex flex-col gap-4 p-6">
      {/* Menu Home di paling atas sidebar */}
      <div
        className="flex w-fit gap-1 rounded-xl border border-slate-200/70 bg-card p-1 dark:border-slate-800 dark:bg-dark-card"
        role="tablist"
        aria-label="Navigasi utama"
      >
        {({
          id: "home" as const,
          label: "Beranda",
          icon: Globe,
        }).map((tab) => {
          const active = false; // Home selalu aktif di posisi pertama
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                // Navigasi ke halaman beranda - reset regulationId dan online preview
                setRegulationId(null);
                setOnlinePreview(null);
                setLibraryTab("lokal");
              }}
              className="relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {active && (
                <motion.span
                  layoutId="library-tab-indicator"
                  transition={springTransition}
                  className="absolute inset-0 rounded-lg bg-primary/10"
                />
              )}
              <tab.icon className="relative h-3.5 w-3.5" />
              <span className="relative">{tab.label}</span>
            </button>
          );
        })}
      </div>

      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Perpustakaan UU</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Koleksi peraturan perundang-undangan lokal dan pencarian online dari
          portal JDIH. Klik kartu untuk membuka Legal Reader;{" "}
          <span className="font-medium">Ctrl+K</span> untuk pencarian cepat,
          atau <span className="font-medium">Ctrl+Shift+K</span> untuk kamus hukum.
        </p>
      </header>

      {/* Tab Lokal | Online dengan indikator layoutId */}
      <div
        className="flex w-fit gap-1 rounded-xl border border-slate-200/70 bg-card p-1 dark:border-slate-800 dark:bg-dark-card"
        role="tablist"
        aria-label="Sumber peraturan"
        hidden={regulationId !== null}
      >
        {([
          { id: "lokal" as const, label: "Lokal", icon: Database },
          { id: "online" as const, label: "Online", icon: Globe },
        ]).map((tab) => {
          const active = libraryTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setLibraryTab(tab.id);
                if (tab.id === "online") setRegulationId(null);
              }}
              className="relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {active && (
                <motion.span
                  layoutId="library-tab-indicator"
                  transition={springTransition}
                  className="absolute inset-0 rounded-lg bg-primary/10"
                />
              )}
              <tab.icon className="relative h-3.5 w-3.5" />
              <span className="relative">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {libraryTab === "online" ? (
        <OnlineSearchViewLazy
          autoQuery={onlineAutoQuery ?? null}
          onConsumedAutoQuery={() => onConsumedOnlineAutoQuery?.()}
          onPreview={(sourceUrl, sourceProvider, title) =>
            setOnlinePreview({ sourceUrl, provider: sourceProvider, title })
          }
          onNotify={(message) => onNotify?.(message)}
        />
      ) : (
        <>
      {/* Bar filter: hierarki, status, urutan */}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Tingkat peraturan
          <select
            value={hierarchyFilter}
            onChange={(event) => setHierarchyFilter(event.target.value)}
            className={SELECT_CLASS}
          >
            {HIERARCHY_FILTER_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Status hukum
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className={SELECT_CLASS}
          >
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Urutkan
          <select
            value={sortMode}
            onChange={(event) => setSortMode(event.target.value as SortMode)}
            className={SELECT_CLASS}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {filtersActive && (
          <button
            type="button"
            onClick={resetFilters}
            className="h-9 rounded-lg px-2 text-xs font-medium text-primary hover:underline"
          >
            Reset filter
          </button>
        )}
      </div>

      {visible === null ? (
        <p className="text-sm text-slate-500">Memuat peraturan…</p>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-2xl border border-dashed border-slate-300 p-6 dark:border-slate-700">
          <p className="text-sm text-slate-500">
            Tidak ada peraturan yang cocok dengan filter saat ini.
          </p>
          {filtersActive && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-primary hover:underline"
            >
              Reset filter
            </button>
          )}
        </div>
      ) : (
        <div className="grid max-w-3xl gap-3">
          {visible.map((regulation) => {
            const meta = cardMeta[regulation.id];
            const memberIds = regFolderMap[regulation.id] ?? [];
            const hasMeta =
              (meta !== undefined &&
                (meta.amendmentCount > 0 || meta.relationChips.length > 0)) ||
              memberIds.length > 0;
            return (
              <div
                key={regulation.id}
                className="relative flex items-start gap-2 rounded-2xl border border-slate-200/70 bg-card p-4 shadow-sm transition-colors hover:border-primary/40 dark:border-slate-800 dark:bg-dark-card dark:hover:border-primary/50"
              >
                <button
                  type="button"
                  onClick={() => onSelect({ kind: "regulation", id: regulation.id })}
                  className="flex min-w-0 flex-1 flex-col gap-1.5 text-left"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{regulation.title}</span>
                    <StatusBadge status={regulation.status} />
                  </span>
                  {regulation.about && (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {regulation.about}
                    </span>
                  )}
                  {regulation.enacted_date && (
                    <span className="text-xs text-slate-400 dark:text-slate-500">
                      Diundangkan {regulation.enacted_date}
                    </span>
                  )}
                  {hasMeta && (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {meta?.amendmentCount ? (
                        <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[0.65rem] font-semibold text-amber-600 dark:text-amber-400">
                          {meta.amendmentCount} perubahan pasal
                        </span>
                      ) : null}
                      {meta?.relationChips.map((chip) => (
                        <span
                          key={chip}
                          className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.65rem] font-semibold text-primary"
                        >
                          {chip}
                        </span>
                      ))}
                      {memberIds.map((fid) => {
                        const folder = folders.find((f) => f.id === fid);
                        if (!folder) return null;
                        return (
                          <span
                            key={fid}
                            className="flex items-center gap-1 rounded-full border border-slate-200 px-2 py-0.5 text-[0.65rem] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: folder.color ?? "#2563EB" }}
                            />
                            {folder.name}
                          </span>
                        );
                      })}
                    </span>
                  )}
                </button>

                {/* Tombol cepat masukkan ke folder mata kuliah */}
                <div className="relative shrink-0">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      setFolderMenuRegId((current) =>
                        current === regulation.id ? null : regulation.id,
                      )
                    }
                    title="Masukkan ke Folder Mata Kuliah"
                    aria-label="Masukkan ke Folder Mata Kuliah"
                  >
                    <FolderPlus />
                  </Button>
                  {folderMenuRegId === regulation.id && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => setFolderMenuRegId(null)}
                      />
                      <div className="absolute top-full right-0 z-40 mt-1 w-56 rounded-xl border border-slate-200 bg-card p-2 shadow-xl dark:border-slate-700 dark:bg-dark-card">
                        <p className="px-2 py-1 text-[0.65rem] font-semibold text-slate-400 uppercase">
                          Simpan ke Folder
                        </p>
                        {folders.length === 0 ? (
                          <p className="px-2 py-1.5 text-xs text-slate-500">
                            Belum ada folder mata kuliah.
                          </p>
                        ) : (
                          folders.map((folder) => {
                            const checked = memberIds.includes(folder.id);
                            return (
                              <button
                                key={folder.id}
                                type="button"
                                onClick={() => void toggleRegInFolder(regulation.id, folder)}
                                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: folder.color ?? "#2563EB" }}
                                />
                                <span className="min-w-0 flex-1 truncate">
                                  {folder.name}
                                </span>
                                {checked && <Check className="h-3.5 w-3.5 text-primary" />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Dialog pratinjau peraturan online */}
      <OnlineRegulationPreviewDialogLazy
        open={onlinePreview !== null}
        sourceUrl={onlinePreview?.sourceUrl ?? null}
        provider={onlinePreview?.provider ?? "bpk"}
        fallbackTitle={onlinePreview?.title ?? ""}
        onClose={() => setOnlinePreview(null)}
        onOpenLocalRegulation={(id) => onSelect({ kind: "regulation", id })}
        onNotify={(message) => onNotify?.(message)}
      />
    </div>
  );
}

// ---------- Kamus Hukum (CRUD + Pencarian) ----------

interface KamusPageProps {
  dbStatus: DbStatus;
  selection: Selection | null;
  onClearSelection: () => void;
  onNotify?: (message: string) => void;
}

export function KamusPage({
  dbStatus,
  selection,
  onClearSelection,
  onNotify,
}: KamusPageProps) {
  const [terms, setTerms] = useState<GlossaryTerm[] | null>(null);
  const [filter, setFilter] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<GlossaryTerm | null>(null);
  const [termName, setTermName] = useState("");
  const [termLang, setTermLang] = useState("Latin");
  const [termCategory, setTermCategory] = useState("");
  const [termDef, setTermDef] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<GlossaryTerm | null>(null);

  const loadGlossary = useCallback(async () => {
    try {
      const rows = await listGlossary();
      setTerms(rows);
    } catch {
      setTerms([]);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void loadGlossary();
  }, [dbStatus, loadGlossary]);

  if (dbStatus !== "ready") return <DbNotice dbStatus={dbStatus} />;

  const openCreate = () => {
    setEditing(null);
    setTermName("");
    setTermLang("Latin");
    setTermCategory("");
    setTermDef("");
    setDialogOpen(true);
  };

  const openEdit = (term: GlossaryTerm) => {
    setEditing(term);
    setTermName(term.term);
    setTermLang(term.language);
    setTermCategory(term.category ?? "");
    setTermDef(term.definition);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!termName.trim() || !termDef.trim()) {
      onNotify?.("Istilah dan definisi wajib diisi.");
      return;
    }
    try {
      if (editing) {
        await updateGlossaryTerm(editing.id, {
          term: termName,
          language: termLang,
          category: termCategory || null,
          definition: termDef,
        });
        onNotify?.(`Istilah "${termName.trim()}" diperbarui.`);
      } else {
        await createGlossaryTerm({
          term: termName,
          language: termLang,
          category: termCategory || null,
          definition: termDef,
        });
        onNotify?.(`Istilah "${termName.trim()}" ditambahkan ke kamus.`);
      }
      setDialogOpen(false);
      void loadGlossary();
    } catch (error) {
      onNotify?.(`Gagal menyimpan istilah: ${String(error)}`);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteGlossaryTerm(deleteTarget.id);
      onNotify?.(`Istilah "${deleteTarget.term}" dihapus.`);
      setDeleteTarget(null);
      void loadGlossary();
    } catch (error) {
      onNotify?.(`Gagal menghapus istilah: ${String(error)}`);
    }
  };

  const selectedTerm =
    selection?.kind === "glossary"
      ? terms?.find((term) => term.id === selection.id) ?? null
      : null;
  const normalized = filter.trim().toLowerCase();
  const filtered =
    terms === null
      ? null
      : terms.filter(
          (term) =>
            !normalized ||
            term.term.toLowerCase().includes(normalized) ||
            term.definition.toLowerCase().includes(normalized),
        );

  return (
    <div className="flex flex-col gap-4 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">Kamus Hukum</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Glosarium istilah hukum Latin dan Belanda beserta artinya. Tekan{" "}
            <span className="font-medium">Ctrl+Shift+K</span> kapan saja untuk
            popup cepat.
          </p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus /> Tambah istilah
        </Button>
      </header>

      {selectedTerm && (
        <div className="max-w-3xl rounded-2xl border border-primary/40 bg-primary/5 p-4">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">
              {selectedTerm.term}
              <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                ({selectedTerm.language}
                {selectedTerm.category ? ` · ${selectedTerm.category}` : ""})
              </span>
            </p>
            <button
              type="button"
              onClick={onClearSelection}
              className="shrink-0 text-xs text-slate-500 hover:underline"
            >
              Tutup
            </button>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            {selectedTerm.definition}
          </p>
        </div>
      )}

      <div className="relative max-w-md">
        <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Saring istilah…"
          className="h-10 w-full rounded-xl border border-input bg-card pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label="Saring istilah kamus"
        />
      </div>

      {filtered === null ? (
        <p className="text-sm text-slate-500">Memuat kamus…</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-slate-500">Tidak ada istilah yang cocok.</p>
      ) : (
        <div className="grid max-w-3xl gap-2">
          {filtered.map((term) => (
            <div
              key={term.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-slate-200/70 bg-card p-3 dark:border-slate-800 dark:bg-dark-card"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  {term.term}
                  <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                    ({term.language}
                    {term.category ? ` · ${term.category}` : ""})
                  </span>
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {term.definition}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => openEdit(term)}
                  title="Edit istilah"
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setDeleteTarget(term)}
                  title="Hapus istilah"
                  className="hover:text-rose-500"
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Dialog tambah / edit istilah */}
      <Dialog open={dialogOpen} onOpenChange={(next) => !next && setDialogOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit Istilah Kamus" : "Tambah Istilah Kamus"}
            </DialogTitle>
            <DialogDescription>
              Istilah otomatis terindeks FTS5 dan langsung muncul di popup cepat
              maupun pencarian Ctrl+K.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Istilah *
              <input
                value={termName}
                onChange={(event) => setTermName(event.target.value)}
                placeholder="mis. Force majeure"
                className={FIELD_CLASS}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Asal bahasa
                <select
                  value={termLang}
                  onChange={(event) => setTermLang(event.target.value)}
                  className={FIELD_CLASS}
                >
                  <option value="Latin">Latin</option>
                  <option value="Belanda">Belanda</option>
                  <option value="Indonesia">Indonesia</option>
                  <option value="Inggris">Inggris</option>
                  <option value="Prancis">Prancis</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Kategori (opsional)
                <input
                  value={termCategory}
                  onChange={(event) => setTermCategory(event.target.value)}
                  placeholder="mis. Asas / Perdata"
                  className={FIELD_CLASS}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Definisi *
              <textarea
                value={termDef}
                onChange={(event) => setTermDef(event.target.value)}
                rows={3}
                className="rounded-lg border border-input bg-background p-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              <X /> Batal
            </Button>
            <Button onClick={() => void handleSave()}>
              <Save /> Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog konfirmasi hapus */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(next) => !next && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Hapus istilah?</DialogTitle>
            <DialogDescription>
              Istilah <strong>{deleteTarget?.term}</strong> akan dihapus dari
              kamus lokal dan indeks pencarian.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()}>
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------- Folder Mata Kuliah (CRUD + Hapus PDF Folder Ini) ----------

interface CourseFoldersPageProps {
  dbStatus: DbStatus;
  onOpenRegulation?: (regulationId: number) => void;
  onNotify?: (message: string) => void;
}

export function CourseFoldersPage({
  dbStatus,
  onOpenRegulation,
  onNotify,
}: CourseFoldersPageProps) {
  const [folders, setFolders] = useState<CourseFolder[] | null>(null);
  const [allRegulations, setAllRegulations] = useState<Regulation[]>([]);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [folderRegs, setFolderRegs] = useState<Regulation[]>([]);
  const [addRegId, setAddRegId] = useState<number | "">("");

  // Dialog buat / edit folder.
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<CourseFolder | null>(null);
  const [folderName, setFolderName] = useState("");
  const [folderSemester, setFolderSemester] = useState("");
  const [folderColor, setFolderColor] = useState(FOLDER_COLOR_PRESETS[0].hex);

  // Dialog konfirmasi hapus folder / hapus PDF folder.
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<CourseFolder | null>(null);
  const [clearPdfTarget, setClearPdfTarget] = useState<{
    folder: CourseFolder;
    pdfPaths: string[];
    totalBytes: number;
  } | null>(null);
  const [clearingPdfs, setClearingPdfs] = useState(false);

  const loadFolders = useCallback(async () => {
    try {
      const [rows, regs] = await Promise.all([
        listCourseFolders(),
        listRegulations(),
      ]);
      setFolders(rows);
      setAllRegulations(regs);
    } catch {
      setFolders([]);
    }
  }, []);

  const loadExpandedItems = useCallback(async (folderId: number) => {
    try {
      const regs = await listRegulationsInFolder(folderId);
      setFolderRegs(regs);
    } catch {
      setFolderRegs([]);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void loadFolders();
  }, [dbStatus, loadFolders]);

  useEffect(() => {
    if (expandedId === null || dbStatus !== "ready") {
      setFolderRegs([]);
      return;
    }
    void loadExpandedItems(expandedId);
  }, [expandedId, dbStatus, loadExpandedItems]);

  if (dbStatus !== "ready") return <DbNotice dbStatus={dbStatus} />;

  const openCreateFolder = () => {
    setEditingFolder(null);
    setFolderName("");
    setFolderSemester("");
    setFolderColor(FOLDER_COLOR_PRESETS[0].hex);
    setFolderDialogOpen(true);
  };

  const openEditFolder = (folder: CourseFolder) => {
    setEditingFolder(folder);
    setFolderName(folder.name);
    setFolderSemester(folder.semester ?? "");
    setFolderColor(folder.color ?? FOLDER_COLOR_PRESETS[0].hex);
    setFolderDialogOpen(true);
  };

  const handleSaveFolder = async () => {
    if (!folderName.trim()) {
      onNotify?.("Nama folder mata kuliah wajib diisi.");
      return;
    }
    try {
      if (editingFolder) {
        await updateCourseFolder(editingFolder.id, {
          name: folderName,
          semester: folderSemester || null,
          color: folderColor,
        });
        onNotify?.(`Folder "${folderName.trim()}" diperbarui.`);
      } else {
        const newId = await createCourseFolder({
          name: folderName,
          semester: folderSemester || null,
          color: folderColor,
        });
        setExpandedId(newId);
        onNotify?.(`Folder "${folderName.trim()}" dibuat.`);
      }
      setFolderDialogOpen(false);
      void loadFolders();
    } catch (error) {
      onNotify?.(`Gagal menyimpan folder: ${String(error)}`);
    }
  };

  const confirmDeleteFolder = async () => {
    if (!deleteFolderTarget) return;
    try {
      await deleteCourseFolder(deleteFolderTarget.id);
      if (expandedId === deleteFolderTarget.id) setExpandedId(null);
      onNotify?.(`Folder "${deleteFolderTarget.name}" dihapus (peraturan & catatan tetap utuh).`);
      setDeleteFolderTarget(null);
      void loadFolders();
    } catch (error) {
      onNotify?.(`Gagal menghapus folder: ${String(error)}`);
    }
  };

  const handleAddRegulation = async (folderId: number) => {
    if (addRegId === "") return;
    try {
      await addRegulationToFolder(folderId, addRegId);
      setAddRegId("");
      onNotify?.("Peraturan ditambahkan ke folder.");
      void loadFolders();
      void loadExpandedItems(folderId);
    } catch (error) {
      onNotify?.(`Gagal menambahkan peraturan: ${String(error)}`);
    }
  };

  const handleRemoveRegulation = async (folderId: number, regId: number) => {
    try {
      await removeRegulationFromFolder(folderId, regId);
      onNotify?.("Peraturan dikeluarkan dari folder.");
      void loadFolders();
      void loadExpandedItems(folderId);
    } catch (error) {
      onNotify?.(`Gagal mengeluarkan peraturan: ${String(error)}`);
    }
  };

  const requestClearFolderPdfs = (folder: CourseFolder, regs: Regulation[]) => {
    const withPdf = regs.filter((r) => Boolean(r.local_pdf_path));
    if (withPdf.length === 0) {
      onNotify?.("Tidak ada file PDF tersimpan di dalam folder ini.");
      return;
    }
    const paths = [...new Set(withPdf.map((r) => r.local_pdf_path as string))];
    const totalBytes = withPdf.reduce((sum, r) => sum + (r.pdf_size_bytes ?? 0), 0);
    setClearPdfTarget({ folder, pdfPaths: paths, totalBytes });
  };

  const confirmClearFolderPdfs = async () => {
    if (!clearPdfTarget) return;
    setClearingPdfs(true);
    let deletedCount = 0;
    const errors: string[] = [];
    for (const path of clearPdfTarget.pdfPaths) {
      try {
        await deletePdfFile(path);
        // Sesuai aturan wajib: hanya kolom file di-reset, pasal/relasi/catatan utuh.
        await resetRegulationPdfByPath(path);
        deletedCount += 1;
      } catch (error) {
        errors.push(String(error));
      }
    }
    setClearingPdfs(false);
    const folderId = clearPdfTarget.folder.id;
    const folderTitle = clearPdfTarget.folder.name;
    setClearPdfTarget(null);
    if (errors.length > 0) {
      onNotify?.(`Berhasil hapus ${deletedCount} PDF dari "${folderTitle}" (${errors.length} gagal).`);
    } else {
      onNotify?.(`${deletedCount} PDF di folder "${folderTitle}" dihapus. Pasal & catatan tetap utuh.`);
    }
    void loadFolders();
    void loadExpandedItems(folderId);
  };

  return (
    <div className="flex flex-col gap-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">Folder Mata Kuliah</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Kelompokkan peraturan per mata kuliah/semester, dan bersihkan file
            PDF per folder untuk menghemat SSD tanpa kehilangan pasal atau catatan.
          </p>
        </div>
        <Button size="sm" onClick={openCreateFolder}>
          <Plus /> Folder baru
        </Button>
      </header>

      {folders === null ? (
        <p className="text-sm text-slate-500">Memuat folder…</p>
      ) : folders.length === 0 ? (
        <div className="max-w-2xl rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
          Belum ada folder mata kuliah. Klik &ldquo;Folder baru&rdquo; untuk
          mulai mengelompokkan peraturan.
        </div>
      ) : (
        <div className="flex max-w-3xl flex-col gap-3">
          {folders.map((folder) => {
            const isExpanded = expandedId === folder.id;
            const memberIds = new Set(folderRegs.map((r) => r.id));
            const availableToAdd = allRegulations.filter((r) => !memberIds.has(r.id));
            const downloadedCount = isExpanded
              ? folderRegs.filter((r) => Boolean(r.local_pdf_path)).length
              : 0;
            return (
              <div
                key={folder.id}
                className="rounded-2xl border border-slate-200/70 bg-card shadow-sm dark:border-slate-800 dark:bg-dark-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedId((current) =>
                        current === folder.id ? null : folder.id,
                      )
                    }
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full"
                      style={{ backgroundColor: folder.color ?? "#2563EB" }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {folder.name}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {folder.semester ?? "Tanpa semester"} ·{" "}
                        {folder.item_count ?? 0} peraturan
                      </span>
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => openEditFolder(folder)}
                      title="Edit folder"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => setDeleteFolderTarget(folder)}
                      title="Hapus folder"
                      className="hover:text-rose-500"
                    >
                      <Trash2 />
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        setExpandedId((current) =>
                          current === folder.id ? null : folder.id,
                        )
                      }
                    >
                      {isExpanded ? "Tutup" : "Buka"}
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="flex flex-col gap-3 border-t border-slate-200/70 p-4 dark:border-slate-800">
                    {/* Bar aksi: tambah peraturan + hapus PDF folder */}
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={addRegId}
                        onChange={(event) =>
                          setAddRegId(
                            event.target.value === "" ? "" : Number(event.target.value),
                          )
                        }
                        aria-label="Pilih peraturan untuk dimasukkan"
                        className="h-8 min-w-[12rem] flex-1 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <option value="">— Masukkan peraturan ke folder —</option>
                        {availableToAdd.map((reg) => (
                          <option key={reg.id} value={reg.id}>
                            {reg.title}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={addRegId === ""}
                        onClick={() => void handleAddRegulation(folder.id)}
                      >
                        <Plus /> Tambah
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={downloadedCount === 0}
                        onClick={() => requestClearFolderPdfs(folder, folderRegs)}
                        title="Hapus semua file PDF di folder ini (teks pasal & catatan tetap utuh)"
                      >
                        <Trash2 /> Hapus PDF Folder Ini
                        {downloadedCount > 0 ? ` (${downloadedCount})` : ""}
                      </Button>
                    </div>

                    {folderRegs.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Folder ini masih kosong.
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {folderRegs.map((reg) => (
                          <li
                            key={reg.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-surface/60 px-3 py-2 dark:border-slate-800 dark:bg-dark-surface/60"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold">
                                {reg.title}
                              </p>
                              <p className="text-[0.68rem] text-slate-500">
                                {reg.local_pdf_path
                                  ? `PDF tersimpan · ${formatBytes(reg.pdf_size_bytes ?? 0)}`
                                  : "PDF belum diunduh"}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {onOpenRegulation && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() => onOpenRegulation(reg.id)}
                                >
                                  <ArrowUpRight /> Baca
                                </Button>
                              )}
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => void handleRemoveRegulation(folder.id, reg.id)}
                                title="Keluarkan dari folder"
                              >
                                <X /> Keluarkan
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Dialog buat / edit folder */}
      <Dialog
        open={folderDialogOpen}
        onOpenChange={(next) => !next && setFolderDialogOpen(false)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingFolder ? "Edit Folder Mata Kuliah" : "Folder Mata Kuliah Baru"}
            </DialogTitle>
            <DialogDescription>
              Kelompokkan peraturan berdasarkan mata kuliah agar rapi dan mudah
              dibersihkan saat semester berakhir.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Nama folder *
              <input
                value={folderName}
                onChange={(event) => setFolderName(event.target.value)}
                placeholder="mis. Hukum Pidana"
                className={FIELD_CLASS}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Semester (opsional)
              <input
                value={folderSemester}
                onChange={(event) => setFolderSemester(event.target.value)}
                placeholder="mis. Semester 4"
                className={FIELD_CLASS}
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Warna penanda
              </span>
              <div className="flex flex-wrap gap-2">
                {FOLDER_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => setFolderColor(preset.hex)}
                    title={preset.label}
                    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
                      folderColor === preset.hex
                        ? "border-primary bg-primary/10 font-medium text-primary"
                        : "border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: preset.hex }}
                    />
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFolderDialogOpen(false)}>
              Batal
            </Button>
            <Button onClick={() => void handleSaveFolder()}>
              <Save /> Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog konfirmasi hapus folder */}
      <Dialog
        open={deleteFolderTarget !== null}
        onOpenChange={(next) => !next && setDeleteFolderTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Hapus folder?</DialogTitle>
            <DialogDescription>
              Folder <strong>{deleteFolderTarget?.name}</strong> akan dihapus.
              Semua peraturan, file PDF, pasal, dan catatan tetap aman di database.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteFolderTarget(null)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => void confirmDeleteFolder()}>
              Hapus Folder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog konfirmasi Hapus PDF Folder Ini */}
      <Dialog
        open={clearPdfTarget !== null}
        onOpenChange={(next) => !next && !clearingPdfs && setClearPdfTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Hapus semua PDF di folder ini?</DialogTitle>
            <DialogDescription>
              <strong>{clearPdfTarget?.pdfPaths.length ?? 0} file PDF</strong>{" "}
              ({formatBytes(clearPdfTarget?.totalBytes ?? 0)}) milik folder{" "}
              <strong>{clearPdfTarget?.folder.name}</strong> akan dihapus dari{" "}
              <code>BlawData/pdfs/</code> dan tautan file di database direset.
              Teks pasal, relasi, catatan, dan highlight TETAP utuh.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setClearPdfTarget(null)}
              disabled={clearingPdfs}
            >
              Batal
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmClearFolderPdfs()}
              disabled={clearingPdfs}
            >
              {clearingPdfs ? "Menghapus…" : "Hapus PDF Folder"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
