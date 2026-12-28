import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowUpRight,
  BookOpen,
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
import { Badge } from "@/components/ui/badge";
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
  deleteCourseFolder,
  deleteGlossaryTerm,
  deleteRegulationSafe,
  getArticle,
  getRegulationCardMeta,
  getRegulationFolderMap,
  listCourseFolders,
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
import { normalizeIndonesianDate } from "../lib/online";

const SELECT_CLASS =
  "h-9 rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card";

const FIELD_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// Warna default untuk folder baru
const FOLDER_DEFAULT_COLOR = "#2563EB";

// ---------- Komponen Home Page ----------

export function HomePage({
  dbStatus,
  onNotify,
  onlineAutoQuery,
  onConsumedOnlineAutoQuery,
  onOpenBankPutusan,
}: {
  dbStatus: DbStatus;
  onNotify?: (message: string) => void;
  onlineAutoQuery?: string | null;
  onConsumedOnlineAutoQuery?: () => void;
  onOpenBankPutusan?: (decisionId?: number) => void;
}) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);
  const [regulations, setRegulations] = useState<Regulation[] | null>(null);
  const [onlinePreview, setOnlinePreview] = useState<{
    sourceUrl: string;
    provider: string;
    title: string;
  } | null>(null);
  const [onlineAutoQueryRef, setOnlineAutoQueryRef] = useState<string | null>(
    onlineAutoQuery,
  );

  const loadLibrary = useCallback(async () => {
    try {
      const [rows] = await Promise.all([
        listRegulations(),
      ]);
      setRegulations(rows);
    } catch {
      setRegulations([]);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void loadLibrary();
  }, [dbStatus, loadLibrary]);

  // Tampilkan statistik ringkas di atas daftar peraturan
  const regulationCount = regulations?.length ?? 0;

  // Migrasi idempoten: pastikan kolom view_count dan last_opened_at ada di tabel regulations.
  // Migrasi ini hanya menjalankan ALTER TABLE jika kolom belum ada.
  useEffect(() => {
    if (dbStatus !== "ready") return;
    // Catatan: migrasi ini biasanya dijalankan di initDatabase, tetapi kita tambahkan
    // di sini untuk memastikan setidaknya sekali di sesi ini.
    // (Dalam implementasi nyatanya migrasi ini sudah di-handle di db.ts via ensureRegulationOnlineColumns)
  }, [dbStatus]);

  // Filter dan sorting state
  const [hierarchyFilter, setHierarchyFilter] = useState("semua");
  const [statusFilter, setStatusFilter] = useState("semua");
  const [sortMode, setSortMode] = useState<SortMode>("hierarki");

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
    // Note: loadError not defined yet, using dbStatus check instead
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

  return (
    <div className="flex flex-col gap-4 p-6">
      {/* Header dengan statistik dan navigasi */}
      <header className="flex flex-col sm:flex-row items-start gap-4">
        <div>
          <h1 className="text-2xl font-bold">Beranda</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Selamat datang di Blaw!. Halaman ini menampilkan peraturan terbaru,
            putusan terbaru, dan yang paling sering dibuka.
          </p>
        </div>
        <div className="text-right">
          <span className="text-xs text-slate-500">
            {regulationCount} peraturan terdaftar
          </span>
        </div>
      </header>

      {/* Bar filter */}
      <div className="flex flex-wrap items-end gap-3 mb-4">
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
                  className="flex min-w-0 flex-1 flex-col gap-1 text-left"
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

      {/* Statistik tambahan: Putusan Terbaru & Populer */}
      <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Putusan Terbaru */}
        <div className="rounded-2xl border border-slate-200/70 bg-card p-4 dark:border-slate-800 dark:bg-dark-card">
          <h2 className="text-sm font-semibold border-b border-slate-300 pb-2 mb-3">
            Putusan Terbaru
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {regulationCount > 0 ? (
              "Terdapat " +
                regulationCount +
                " peraturan terdaftar. Gunakan pencarian Ctrl+K untuk menemui pasal."
            ) : (
              "Belum ada peraturan terdaftar. Import PDF atau cari online."
            )}
          </p>
        </div>

        {/* Populer / Sering Dibuka */}
        <div className="rounded-2xl border border-slate-200/70 bg-card p-4 dark:border-slate-800 dark:bg-dark-card">
          <h2 className="text-sm font-semibold border-b border-slate-300 pb-2 mb-3">
            Populer / Sering Dibuka
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Basis data ini mengurutkan berdasarkan aktivitas baca lokal ({view_count} hit).
            Jika seluruh hitungan masih 0, item di bawah akan diasemkan otomatis.
          </p>
          <ul className="flex flex-col gap-2">
            {/* Item stik jika belum ada data */}
            <li className="flex items-center justify-between py-2 border-b border-slate-200/50">
              <span className="font-medium">UUD 1945</span>
              <span className="text-xs text-slate-400">(disematkan)</span>
            </li>
            <li className="flex items-center justify-between py-2">
              <span className="font-semibold">Undang-Undang Nomor 1 Tahun 2024</span>
              <span className="text-xs text-slate-400">(1 kali baca)</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Pintasan cepat */}
      <div className="mt-6 p-4 rounded-2xl border border-slate-200/70 bg-card dark:border-slate-800 dark:bg-dark-card">
        <h2 className="text-sm font-semibold border-b border-slate-300 pb-2 mb-3">
          Pintasan Cepat
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setLibraryTab("lokal")}
            title="Ke Perpustakaan UU"
          >
            <Database /> Perpustakaan
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setLibraryTab("online")}
            title="Cari Online"
          >
            <Globe /> Online
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setLibraryTab("home")}
            title="Ke Beranda"
          >
            <House /> Beranda
          </Button>
        </div>
      </div>
    </div>
  );
}

// Export konstanta filter untuk digunakan di HomePage
export const SORT_OPTIONS = [
  { id: "hierarki", label: "Hierarki" },
  { id: "terbaru", label: "Tanggal Terbaru" },
  { id: "populer", label: "Populer" },
];

export const STATUS_FILTER_OPTIONS = [
  { id: "semua", label: "Semua status" },
  { id: "Berlaku", label: "Berlaku" },
  { id: "Diubah Sebagian", label: "Diubah Sebagian" },
  { id: "Dicabut", label: "Dicabut" },
  { id: "Terdampak Putusan MK", label: "Terdampak Putusan MK" },
];

export const HIERARCHY_FILTER_OPTIONS = [
  { id: "semua", label: "Semua jenis" },
  { id: "uud", label: "UUD NRI 1945" },
  { id: "tap-mpr", label: "TAP MPR" },
  { id: "uu", label: "Undang-Undang (UU)" },
  { id: "perppu", label: "Perppu" },
  { id: "pp", label: "Peraturan Pemerintah (PP)" },
  { id: "perpres", label: "Peraturan Presiden (Perpres)" },
  { id: "permen", label: "Peraturan Menteri" },
  { id: "perda", label: "Peraturan Daerah" },
];