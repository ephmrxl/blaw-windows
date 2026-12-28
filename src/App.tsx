import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Menu,
  Minus,
  Moon,
  NotebookPen,
  Scale,
  Scaling,
  ScrollText,
  Settings,
  ShieldCheck,
  Square,
  Sun,
  TriangleAlert,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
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
  getDb,
  getStorageConfig,
  setCustomStorageDir,
  type DbStatus,
  type Selection,
  type StorageConfigInfo,
} from "./lib/db";
import { getPdfStorageStats, importPdfPaths, type PdfStorageStats } from "./lib/pdf-storage";
import { formatBytes } from "./lib/pdf-utils";
import {
  exportBackupZip,
  inspectBackupZip,
  stageRestoreBackupZip,
  type BackupExportInfo,
  type BackupInspectInfo,
  type RestoreStageInfo,
} from "./lib/backup";
import { CommandPalette } from "./components/CommandPalette";
import { CatatanKuliahPage } from "./components/CatatanKuliahPage";
import { QuickGlossaryDialog } from "./components/QuickGlossaryDialog";
import {
  CourseFoldersPage,
  KamusPage,
  PerpustakaanPage,
} from "./components/pages";
import "./App.css";

// Halaman PDF Vault dimuat malas (berisi dialog shadcn + daftar file) agar
// chunk utama tetap ringan; pdfjs-dist sendiri dipisah di dalam PdfViewer.
const PdfVaultPageLazy = lazy(() => import("./components/PdfVaultPage"));
const BankPutusanPageLazy = lazy(() => import("./components/BankPutusanPage"));

type PageKey =
  | "perpustakaan"
  | "putusan"
  | "pdf-vault"
  | "catatan"
  | "kamus"
  | "folder"
  | "pengaturan";

type Theme = "light" | "dark";

interface NavItem {
  key: PageKey;
  label: string;
  icon: LucideIcon;
}

interface ScaleControlsProps {
  uiScale: number;
  onUiScaleChange: (value: number) => void;
  readerScale: number;
  onReaderScaleChange: (value: number) => void;
}

interface TitleBarProps extends ScaleControlsProps {
  theme: Theme;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}

interface SidebarProps {
  open: boolean;
  activePage: PageKey;
  onSelect: (page: PageKey) => void;
  onToggle: () => void;
}

const NAV_ITEMS: NavItem[] = [
  { key: "perpustakaan", label: "Perpustakaan UU", icon: BookOpen },
  { key: "putusan", label: "Bank Putusan", icon: Scale },
  { key: "pdf-vault", label: "PDF Vault", icon: FileText },
  { key: "catatan", label: "Catatan Kuliah", icon: NotebookPen },
  { key: "kamus", label: "Kamus Hukum", icon: ScrollText },
  { key: "folder", label: "Folder Mata Kuliah", icon: FolderOpen },
  { key: "pengaturan", label: "Pengaturan", icon: Settings },
];

const UI_SCALE_MIN = 80;
const UI_SCALE_MAX = 130;
const READER_SCALE_MIN = 85;
const READER_SCALE_MAX = 140;

const ICON_BUTTON_CLASS =
  "flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700/60 dark:hover:text-white";

// Fallback aman: di luar konteks Tauri (mis. browser biasa) semua aksi
// jendela dilewati tanpa melempar error.
const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function loadStoredNumber(
  key: string,
  fallback: number,
  min: number,
  max: number,
) {
  const stored = Number(localStorage.getItem(key));
  return Number.isFinite(stored) && stored >= min && stored <= max
    ? stored
    : fallback;
}

function loadTheme(): Theme {
  return localStorage.getItem("blaw:theme") === "dark" ? "dark" : "light";
}

function BlawLogo() {
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[30%] bg-primary text-sm font-black text-white shadow-sm select-none">
      B!
    </span>
  );
}

function ScaleControls({
  uiScale,
  onUiScaleChange,
  readerScale,
  onReaderScaleChange,
}: ScaleControlsProps) {
  return (
    <div className="flex flex-col gap-5">
      <label className="flex flex-col gap-2">
        <span className="flex items-center justify-between text-sm font-medium">
          Skala UI
          <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary dark:bg-accent/15 dark:text-accent">
            {uiScale}%
          </span>
        </span>
        <input
          type="range"
          min={UI_SCALE_MIN}
          max={UI_SCALE_MAX}
          step={5}
          value={uiScale}
          onChange={(event) => onUiScaleChange(Number(event.target.value))}
          className="accent-primary"
        />
        <span className="text-xs text-slate-500 dark:text-slate-400">
          80%–130% · Pintasan: Ctrl+= / Ctrl+- / Ctrl+0
        </span>
      </label>

      <label className="flex flex-col gap-2">
        <span className="flex items-center justify-between text-sm font-medium">
          Skala Teks Bacaan
          <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary dark:bg-accent/15 dark:text-accent">
            {readerScale}%
          </span>
        </span>
        <input
          type="range"
          min={READER_SCALE_MIN}
          max={READER_SCALE_MAX}
          step={5}
          value={readerScale}
          onChange={(event) => onReaderScaleChange(Number(event.target.value))}
          className="accent-primary"
        />
        <span className="text-xs text-slate-500 dark:text-slate-400">
          85%–140% · Hanya memengaruhi teks pasal di area baca, bukan
          antarmuka.
        </span>
      </label>
    </div>
  );
}

function TitleBar({
  theme,
  onToggleTheme,
  onOpenPalette,
  uiScale,
  onUiScaleChange,
  readerScale,
  onReaderScaleChange,
}: TitleBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  // Sinkronkan status isMaximized dengan jendela Tauri v2 yang asli.
  useEffect(() => {
    if (!inTauri) return;
    const appWindow = getCurrentWindow();
    let cancelled = false;
    let unlistenResize: (() => void) | undefined;

    const syncMaximized = () => {
      void appWindow
        .isMaximized()
        .then((maximized) => {
          if (!cancelled) setIsMaximized(maximized);
        })
        .catch(() => undefined);
    };

    syncMaximized();
    void appWindow
      .onResized(() => {
        syncMaximized();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenResize = fn;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unlistenResize?.();
    };
  }, []);

  const handleMinimize = () => {
    if (inTauri) void getCurrentWindow().minimize().catch(() => undefined);
  };
  const handleToggleMaximize = () => {
    if (!inTauri) return;
    const appWindow = getCurrentWindow();
    void appWindow
      .toggleMaximize()
      .then(() => appWindow.isMaximized())
      .then((maximized) => setIsMaximized(maximized))
      .catch(() => undefined);
  };
  const handleClose = () => {
    if (inTauri) void getCurrentWindow().close().catch(() => undefined);
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200/70 bg-card pl-3 dark:border-slate-800 dark:bg-dark-sidebar">
      {/* Area geser + double-click maximize/restore; anak diberi pointer-events-none
          agar klik pada logo/judul tetap diteruskan ke drag region. */}
      <div
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
        className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2.5 select-none"
      >
        <span className="pointer-events-none flex items-center gap-2.5">
          <BlawLogo />
          <span className="truncate text-sm font-semibold tracking-wide">
            Blaw!
          </span>
        </span>
      </div>

      <div className="flex h-full items-center gap-1 pr-2">
        <button
          type="button"
          onClick={onOpenPalette}
          title="Cari (Ctrl+K)"
          className="mr-1 hidden h-8 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs text-slate-500 transition-colors hover:border-primary/40 hover:text-slate-800 sm:flex dark:border-slate-700 dark:text-slate-400 dark:hover:text-white"
        >
          Cari…
          <kbd className="rounded border border-slate-300 px-1 text-[0.6rem] dark:border-slate-600">
            Ctrl K
          </kbd>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          title={
            theme === "dark" ? "Ganti ke mode terang" : "Ganti ke mode gelap"
          }
          className={ICON_BUTTON_CLASS}
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            title="Skala tampilan"
            className={ICON_BUTTON_CLASS}
          >
            <Scaling className="h-4 w-4" />
          </button>
          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute top-full right-0 z-50 mt-2 w-80 rounded-xl border border-slate-200 bg-card p-4 shadow-xl dark:border-slate-700 dark:bg-dark-card">
                <p className="mb-3 text-sm font-semibold">Skala Tampilan</p>
                <ScaleControls
                  uiScale={uiScale}
                  onUiScaleChange={onUiScaleChange}
                  readerScale={readerScale}
                  onReaderScaleChange={onReaderScaleChange}
                />
              </div>
            </>
          )}
        </div>

        <div
          className="mx-1.5 h-5 w-px bg-slate-200 dark:bg-slate-700"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={handleMinimize}
          title="Perkecil"
          className={ICON_BUTTON_CLASS}
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={handleToggleMaximize}
          title={isMaximized ? "Pulihkan ukuran jendela" : "Perbesar jendela"}
          aria-label={isMaximized ? "Pulihkan ukuran jendela" : "Perbesar jendela"}
          className={ICON_BUTTON_CLASS}
        >
          {isMaximized ? (
            <Copy className="h-3.5 w-3.5" />
          ) : (
            <Square className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={handleClose}
          title="Tutup"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-rose-500 hover:text-white dark:text-slate-300"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}

function Sidebar({ open, activePage, onSelect, onToggle }: SidebarProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  return (
    <motion.aside
      initial={false}
      animate={{ width: open ? "15rem" : "4rem" }}
      transition={springTransition}
      className="relative flex h-full shrink-0 flex-col overflow-hidden border-r border-slate-200/70 bg-sidebar dark:border-slate-800 dark:bg-dark-sidebar"
    >
      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-2">
        {NAV_ITEMS.map((item) => {
          const isActive = item.key === activePage;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelect(item.key)}
              title={open ? undefined : item.label}
              className={`relative flex h-11 shrink-0 items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition-colors ${
                isActive
                  ? "text-primary dark:text-accent"
                  : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white"
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="sidebar-active-indicator"
                  transition={springTransition}
                  className="absolute inset-0 rounded-xl bg-primary/10 dark:bg-accent/15"
                />
              )}
              <item.icon className="relative h-5 w-5 shrink-0" />
              {open && <span className="relative truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-slate-200/70 p-2 dark:border-slate-800">
        <button
          type="button"
          onClick={onToggle}
          title={open ? "Ciutkan sidebar (Ctrl+B)" : "Buka sidebar (Ctrl+B)"}
          className={`flex h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white ${
            open ? "" : "justify-center"
          }`}
        >
          <Menu className="h-5 w-5 shrink-0" />
          {open && <span className="truncate">Ctrl+B</span>}
        </button>
      </div>
    </motion.aside>
  );
}

function PdfStorageSection({
  onOpenPdfVault,
  onNotify,
}: {
  onOpenPdfVault: () => void;
  onNotify: (message: string) => void;
}) {
  const [stats, setStats] = useState<PdfStorageStats | null>(null);
  const [config, setConfig] = useState<StorageConfigInfo | null>(null);
  const [updatingPath, setUpdatingPath] = useState(false);

  useEffect(() => {
    if (!inTauri) return;
    let cancelled = false;
    Promise.all([getPdfStorageStats(), getStorageConfig()])
      .then(([statsResult, configResult]) => {
        if (cancelled) return;
        setStats(statsResult);
        setConfig(configResult);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePickStorageFolder = async () => {
    if (!inTauri) return;
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Pilih Folder Penyimpanan Data Blaw!",
      });
      if (!selected || typeof selected !== "string") return;
      setUpdatingPath(true);
      const updated = await setCustomStorageDir(selected);
      setConfig(updated);
      onNotify(
        "Lokasi penyimpanan baru disimpan. Restart Blaw! agar database & PDF beralih ke folder tersebut.",
      );
    } catch (error) {
      onNotify(`Gagal mengganti folder penyimpanan: ${String(error)}`);
    } finally {
      setUpdatingPath(false);
    }
  };

  const handleResetStorageFolder = async () => {
    if (!inTauri) return;
    setUpdatingPath(true);
    try {
      const updated = await setCustomStorageDir(null);
      setConfig(updated);
      onNotify(
        "Lokasi penyimpanan dikembalikan ke default. Restart Blaw! untuk menerapkan perubahan.",
      );
    } catch (error) {
      onNotify(`Gagal mereset folder penyimpanan: ${String(error)}`);
    } finally {
      setUpdatingPath(false);
    }
  };

  const handleOpenDataFolder = () => {
    if (!config) return;
    void revealItemInDir(config.active_root).catch(() => {
      onNotify("Gagal membuka folder data di Windows Explorer.");
    });
  };

  return (
    <section className="max-w-2xl rounded-2xl border border-slate-200/70 bg-card p-6 shadow-sm dark:border-slate-800 dark:bg-dark-card">
      <h2 className="mb-2 text-base font-semibold">Penyimpanan Data &amp; PDF</h2>
      {stats ? (
        <p className="mb-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {stats.file_count} PDF tersimpan · {formatBytes(stats.total_bytes)}{" "}
          dipakai di <code className="text-xs">pdfs/</code>. Menghapus PDF hanya
          menghapus file fisik — teks pasal, relasi, catatan, dan highlight
          tetap utuh.
        </p>
      ) : (
        <p className="mb-3 text-sm text-slate-500">
          {inTauri
            ? "Memuat statistik penyimpanan…"
            : "Statistik penyimpanan hanya tersedia pada aplikasi desktop Tauri."}
        </p>
      )}

      {config && (
        <div className="mb-4 rounded-xl border border-slate-200/70 bg-surface/60 p-3 text-xs dark:border-slate-800 dark:bg-dark-surface/60">
          <p className="mb-1 flex flex-wrap items-center gap-2 font-medium text-slate-600 dark:text-slate-300">
            Lokasi folder data aktif:
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.65rem] font-semibold text-primary">
              {config.is_custom
                ? "Kustom"
                : config.mode === "dev"
                  ? "Default (Dev)"
                  : "Default (Windows)"}
            </span>
          </p>
          <p className="break-all font-mono text-[0.7rem] text-slate-700 dark:text-slate-200">
            {config.active_root}
          </p>
          <p className="mt-1.5 leading-relaxed text-slate-500 dark:text-slate-400">
            Perubahan lokasi folder (mis. ke drive D:, OneDrive, atau Google
            Drive) berlaku setelah <strong>restart aplikasi</strong>. Salin isi
            folder lama secara manual bila ingin memindahkan data sebelumnya.
          </p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onOpenPdfVault}>
          Kelola di PDF Vault
        </Button>
        {inTauri && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={updatingPath}
              onClick={() => void handlePickStorageFolder()}
            >
              Pilih Folder Penyimpanan
            </Button>
            {config && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenDataFolder}
              >
                Buka Folder Data
              </Button>
            )}
            {config?.is_custom && (
              <Button
                variant="ghost"
                size="sm"
                disabled={updatingPath}
                onClick={() => void handleResetStorageFolder()}
              >
                Kembalikan Default
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function backupDateLabel(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatBackupTimestamp(unixSeconds: number | null): string {
  if (!unixSeconds) return "Tanggal tidak diketahui";
  try {
    return new Date(unixSeconds * 1000).toLocaleString("id-ID", {
      dateStyle: "long",
      timeStyle: "short",
    });
  } catch {
    return "Tanggal tidak diketahui";
  }
}

function BackupRestoreSection({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [includePdfs, setIncludePdfs] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<BackupExportInfo | null>(null);

  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [restoreStep, setRestoreStep] = useState<"confirm" | "staged">("confirm");
  const [inspecting, setInspecting] = useState(false);
  const [staging, setStaging] = useState(false);
  const [inspectInfo, setInspectInfo] = useState<BackupInspectInfo | null>(null);
  const [stageInfo, setStageInfo] = useState<RestoreStageInfo | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [zipPath, setZipPath] = useState<string | null>(null);

  const handleBackup = async () => {
    if (!inTauri) {
      setExportError("Backup memerlukan aplikasi desktop Tauri.");
      return;
    }
    setExportError(null);
    try {
      const selected = await saveDialog({
        title: "Simpan Backup Blaw!",
        defaultPath: `Blaw-Backup-${backupDateLabel()}.zip`,
        filters: [{ name: "Arsip ZIP", extensions: ["zip"] }],
      });
      if (!selected || typeof selected !== "string") return;
      const destination = selected.toLowerCase().endsWith(".zip")
        ? selected
        : `${selected}.zip`;
      setExporting(true);
      const info = await exportBackupZip(destination, includePdfs);
      setExportInfo(info);
      onNotify(
        `Backup tersimpan: ${info.destination_path.split(/[\\/]/).pop()} (${formatBytes(info.file_size_bytes)}).`,
      );
    } catch (error) {
      setExportError(`Gagal membuat backup: ${String(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePickRestore = async () => {
    if (!inTauri) return;
    try {
      const selected = await openDialog({
        multiple: false,
        directory: false,
        title: "Pilih File Backup Blaw! (.zip)",
        filters: [{ name: "Arsip ZIP", extensions: ["zip"] }],
      });
      if (!selected || typeof selected !== "string") return;
      setZipPath(selected);
      setInspectInfo(null);
      setStageInfo(null);
      setRestoreError(null);
      setRestoreStep("confirm");
      setRestoreDialogOpen(true);
      setInspecting(true);
      try {
        const info = await inspectBackupZip(selected);
        setInspectInfo(info);
      } catch (error) {
        setRestoreError(String(error));
      } finally {
        setInspecting(false);
      }
    } catch (error) {
      onNotify(`Gagal membuka dialog file: ${String(error)}`);
    }
  };

  const handleStageRestore = async () => {
    if (!zipPath) return;
    setStaging(true);
    setRestoreError(null);
    try {
      const info = await stageRestoreBackupZip(zipPath);
      setStageInfo(info);
      setRestoreStep("staged");
      onNotify(
        "Restore dijadwalkan. Tutup lalu buka ulang aplikasi agar database & PDF dipulihkan.",
      );
    } catch (error) {
      setRestoreError(String(error));
    } finally {
      setStaging(false);
    }
  };

  const closeRestoreDialog = () => {
    if (staging) return;
    setRestoreDialogOpen(false);
  };

  return (
    <section className="max-w-2xl rounded-2xl border border-slate-200/70 bg-card p-6 shadow-sm dark:border-slate-800 dark:bg-dark-card">
      <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
        <Archive className="h-4 w-4 text-primary" />
        Backup &amp; Restore Data
      </h2>
      <p className="mb-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        Buat arsip <code className="text-xs">.zip</code> berisi database{" "}
        <code className="text-xs">blaw.db</code> (setelah checkpoint WAL) beserta{" "}
        <code className="text-xs">manifest.json</code>, dan opsional seluruh PDF
        tersimpan. Restore bersifat aman: arsip diekstrak ke folder staging lalu
        diterapkan saat aplikasi dibuka ulang, didahului backup pengaman otomatis.
      </p>

      <label className="mb-4 flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-surface/60 p-3 text-xs dark:border-slate-800 dark:bg-dark-surface/60">
        <input
          type="checkbox"
          checked={includePdfs}
          onChange={(event) => setIncludePdfs(event.target.checked)}
          disabled={exporting}
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        />
        <span>
          <span className="block font-medium text-slate-700 dark:text-slate-200">
            Sertakan file PDF (<code className="text-[0.7rem]">BlawData/pdfs/</code>)
          </span>
          <span className="mt-0.5 block leading-relaxed text-slate-500 dark:text-slate-400">
            Jika tidak dicentang, backup hanya berisi database, catatan,
            highlight, relasi, dan putusan — tanpa file PDF fisik.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => void handleBackup()}
          disabled={exporting || !inTauri}
        >
          <Download />
          {exporting ? "Membuat backup…" : "Backup Sekarang (.zip)"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handlePickRestore()}
          disabled={inspecting || !inTauri}
        >
          <ArchiveRestore />
          {inspecting ? "Memeriksa arsip…" : "Pulihkan dari Backup (.zip)"}
        </Button>
      </div>

      {!inTauri && (
        <p className="mt-3 text-xs text-slate-500">
          Backup &amp; restore hanya tersedia pada aplikasi desktop Tauri.
        </p>
      )}

      {exportError && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-rose-300/60 bg-rose-50/70 p-3 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {exportError}
        </p>
      )}

      {exportInfo && (
        <div className="mt-3 flex flex-col gap-1.5 rounded-xl border border-emerald-300/60 bg-emerald-50/70 p-3 text-xs dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <p className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            Backup berhasil dibuat ({formatBytes(exportInfo.file_size_bytes)})
          </p>
          <p className="break-all font-mono text-[0.68rem] text-emerald-800/90 dark:text-emerald-200/90">
            {exportInfo.destination_path}
          </p>
          <p className="text-emerald-800/90 dark:text-emerald-200/90">
            Database {formatBytes(exportInfo.db_size_bytes)} ·{" "}
            {exportInfo.includes_pdfs
              ? `${exportInfo.pdf_count} PDF (${formatBytes(exportInfo.pdf_total_bytes)})`
              : "tanpa file PDF"}{" "}
            · {formatBackupTimestamp(exportInfo.created_at_unix)}
          </p>
          <div>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                void revealItemInDir(exportInfo.destination_path).catch(() =>
                  onNotify("Gagal membuka folder backup di Explorer."),
                )
              }
            >
              <FolderOpen /> Tampilkan di Explorer
            </Button>
          </div>
        </div>
      )}

      <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-slate-200/70 bg-surface/60 p-3 text-[0.7rem] leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-dark-surface/60 dark:text-slate-400">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
        Saat restore diterapkan, data aktif lama otomatis diamankan ke{" "}
        <code className="text-[0.68rem]">pre-restore-backup/</code> di folder
        penyimpanan aktif. Jangan lanjut mengubah data sebelum aplikasi dibuka
        ulang.
      </p>

      {/* Dialog pratinjau & konfirmasi restore */}
      <Dialog
        open={restoreDialogOpen}
        onOpenChange={(next) => !next && closeRestoreDialog()}
      >
        <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArchiveRestore className="h-4 w-4 text-primary" />
              {restoreStep === "staged"
                ? "Restore Dijadwalkan"
                : "Pulihkan dari Backup"}
            </DialogTitle>
            <DialogDescription>
              {restoreStep === "staged"
                ? "Database dan PDF akan dipulihkan otomatis saat Blaw! dibuka kembali."
                : "Periksa isi arsip sebelum menjadwalkan restore."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 text-xs">
            {inspecting && restoreStep === "confirm" && !restoreError && (
              <p className="py-6 text-center text-slate-500">
                Memeriksa arsip backup…
              </p>
            )}

            {restoreError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-300/60 bg-rose-50/70 p-3 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
              >
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="leading-relaxed">{restoreError}</p>
              </div>
            )}

            {restoreStep === "confirm" && !inspecting && inspectInfo && (
              <>
                <div className="rounded-xl border border-slate-200/70 bg-surface/60 p-3 dark:border-slate-800 dark:bg-dark-surface/60">
                  <p className="mb-1 font-semibold">
                    {inspectInfo.backup_filename}
                  </p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.72rem]">
                    <dt className="text-slate-500">Tanggal backup</dt>
                    <dd>{formatBackupTimestamp(inspectInfo.created_at_unix)}</dd>
                    <dt className="text-slate-500">Ukuran arsip</dt>
                    <dd>{formatBytes(inspectInfo.zip_size_bytes)}</dd>
                    <dt className="text-slate-500">Ukuran database</dt>
                    <dd>{formatBytes(inspectInfo.db_size_bytes)}</dd>
                    <dt className="text-slate-500">File PDF</dt>
                    <dd>
                      {inspectInfo.includes_pdfs
                        ? `${inspectInfo.pdf_count} file (${formatBytes(inspectInfo.pdf_total_bytes)})`
                        : "Tidak disertakan dalam arsip"}
                    </dd>
                    <dt className="text-slate-500">Versi schema DB</dt>
                    <dd>
                      {inspectInfo.db_schema_version
                        ? `v${inspectInfo.db_schema_version}`
                        : "Tidak tercatat di manifest"}
                    </dd>
                    <dt className="text-slate-500">Database valid</dt>
                    <dd>{inspectInfo.has_db ? "Ya (blaw.db ada)" : "Tidak"}</dd>
                  </dl>
                </div>
                <div className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="leading-relaxed">
                    Restore akan <strong>mengganti database aktif</strong>
                    {inspectInfo.includes_pdfs
                      ? " dan seluruh folder PDF aktif"
                      : " (folder PDF aktif tidak diubah karena arsip tidak menyertakan PDF)"}{" "}
                    saat aplikasi dibuka ulang. Database/PDF lama otomatis
                    disalin ke <code>pre-restore-backup/</code>. Setelah
                    dijadwalkan, tutup lalu buka ulang Blaw! untuk menerapkan.
                  </p>
                </div>
              </>
            )}

            {restoreStep === "staged" && stageInfo && (
              <div className="flex flex-col gap-2">
                <div className="rounded-xl border border-emerald-300/60 bg-emerald-50/70 p-3 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <p className="font-semibold">Restore berhasil dijadwalkan</p>
                  <p className="mt-1 leading-relaxed">{stageInfo.message}</p>
                </div>
                <ul className="list-disc space-y-1 pl-5 leading-relaxed text-slate-600 dark:text-slate-300">
                  <li>
                    Database {formatBytes(stageInfo.db_size_bytes)} akan
                    menggantikan <code>blaw.db</code> aktif.
                  </li>
                  <li>
                    {stageInfo.includes_pdfs
                      ? `${stageInfo.pdf_count} file PDF akan menggantikan folder pdfs/ aktif.`
                      : "Folder PDF aktif tidak akan diubah (arsip tidak menyertakan PDF)."}
                  </li>
                  <li>
                    Backup pengaman data lama dibuat otomatis ke{" "}
                    <code>pre-restore-backup/</code> saat startup.
                  </li>
                  <li>
                    <strong>Jangan ubah data lagi</strong> sebelum aplikasi
                    dibuka ulang, karena perubahan tersebut akan tertimpa.
                  </li>
                </ul>
                <p className="break-all font-mono text-[0.65rem] text-slate-400">
                  Staging: {stageInfo.pending_dir}
                </p>
              </div>
            )}
          </div>

          <DialogFooter>
            {restoreStep === "staged" ? (
              <>
                <Button variant="outline" onClick={closeRestoreDialog}>
                  Nanti
                </Button>
                <Button
                  onClick={() => {
                    if (inTauri) {
                      void getCurrentWindow()
                        .close()
                        .catch(() => undefined);
                    }
                  }}
                >
                  Tutup Aplikasi Sekarang
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={closeRestoreDialog}
                  disabled={staging}
                >
                  Batal
                </Button>
                <Button
                  onClick={() => void handleStageRestore()}
                  disabled={inspecting || staging || !inspectInfo?.has_db}
                >
                  {staging ? "Menjadwalkan restore…" : "Jadwalkan Restore"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function SettingsPage({
  theme,
  onToggleTheme,
  onOpenPdfVault,
  onNotify,
  uiScale,
  onUiScaleChange,
  readerScale,
  onReaderScaleChange,
}: ScaleControlsProps & {
  theme: Theme;
  onToggleTheme: () => void;
  onOpenPdfVault: () => void;
  onNotify: (message: string) => void;
}) {
  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Pengaturan</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Semua preferensi tampilan langsung diterapkan dan tersimpan otomatis
          di perangkat ini.
        </p>
      </header>

      <section className="max-w-2xl rounded-2xl border border-slate-200/70 bg-card p-6 shadow-sm dark:border-slate-800 dark:bg-dark-card">
        <h2 className="mb-4 text-base font-semibold">Tema Tampilan</h2>
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-700/50"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
          {theme === "dark" ? "Gunakan mode terang" : "Gunakan mode gelap"}
        </button>
      </section>

      <section className="max-w-2xl rounded-2xl border border-slate-200/70 bg-card p-6 shadow-sm dark:border-slate-800 dark:bg-dark-card">
        <h2 className="mb-4 text-base font-semibold">Skala Tampilan</h2>
        <ScaleControls
          uiScale={uiScale}
          onUiScaleChange={onUiScaleChange}
          readerScale={readerScale}
          onReaderScaleChange={onReaderScaleChange}
        />
      </section>

      <PdfStorageSection onOpenPdfVault={onOpenPdfVault} onNotify={onNotify} />
      <BackupRestoreSection onNotify={onNotify} />
    </div>
  );
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [isSidebarOpen, setIsSidebarOpen] = useState(
    () => localStorage.getItem("blaw:sidebar-open") !== "false",
  );
  const [uiScale, setUiScale] = useState(() =>
    loadStoredNumber("blaw:ui-scale", 100, UI_SCALE_MIN, UI_SCALE_MAX),
  );
  const [readerScale, setReaderScale] = useState(() =>
    loadStoredNumber(
      "blaw:reader-scale",
      100,
      READER_SCALE_MIN,
      READER_SCALE_MAX,
    ),
  );
  const [activePage, setActivePage] = useState<PageKey>("perpustakaan");
  const [dbStatus, setDbStatus] = useState<DbStatus>("loading");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickGlossaryOpen, setQuickGlossaryOpen] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pdfImportKey, setPdfImportKey] = useState(0);
  const [onlineAutoQuery, setOnlineAutoQuery] = useState<string | null>(null);

  // Buka koneksi database + migrasi + seed saat aplikasi mulai.
  useEffect(() => {
    let cancelled = false;
    getDb()
      .then((db) => {
        if (!cancelled) setDbStatus(db ? "ready" : "unavailable");
      })
      .catch(() => {
        if (!cancelled) setDbStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Drag-and-drop native Tauri v2 (WebView2): impor file .pdf yang dilepas
  // ke jendela aplikasi mana pun.
  useEffect(() => {
    if (!inTauri) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDraggingFiles(true);
        } else if (payload.type === "leave") {
          setIsDraggingFiles(false);
        } else if (payload.type === "drop") {
          setIsDraggingFiles(false);
          const paths = payload.paths ?? [];
          if (paths.length === 0) return;
          void (async () => {
            const result = await importPdfPaths(paths);
            setPdfImportKey((key) => key + 1);
            setActivePage("pdf-vault");
            if (result.errors.length > 0) {
              setToast(`Impor PDF: ${result.errors.join("; ")}`);
            } else {
              setToast(
                `${result.imported.length} PDF masuk ke BlawData/pdfs/.`,
              );
            }
          })();
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Toast otomatis hilang.
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    localStorage.setItem("blaw:theme", theme);
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("blaw:sidebar-open", String(isSidebarOpen));
  }, [isSidebarOpen]);

  useEffect(() => {
    localStorage.setItem("blaw:ui-scale", String(uiScale));
    document.documentElement.style.fontSize = `${uiScale}%`;
  }, [uiScale]);

  useEffect(() => {
    localStorage.setItem("blaw:reader-scale", String(readerScale));
    document.documentElement.style.setProperty(
      "--reader-font-scale",
      `${readerScale}%`,
    );
  }, [readerScale]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      switch (event.key) {
        case "b":
        case "B":
          event.preventDefault();
          setIsSidebarOpen((open) => !open);
          break;
      case "k":
      case "K":
        event.preventDefault();
        if (event.shiftKey) {
          setQuickGlossaryOpen((open) => !open);
        } else {
          setPaletteOpen((open) => !open);
        }
        break;
        case "=":
        case "+":
          event.preventDefault();
          setUiScale((scale) => clamp(scale + 10, UI_SCALE_MIN, UI_SCALE_MAX));
          break;
        case "-":
        case "_":
          event.preventDefault();
          setUiScale((scale) => clamp(scale - 10, UI_SCALE_MIN, UI_SCALE_MAX));
          break;
        case "0":
          event.preventDefault();
          setUiScale(100);
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const toggleTheme = () =>
    setTheme((current) => (current === "dark" ? "light" : "dark"));

  const handlePaletteSelect = (chosen: Selection) => {
    setSelection(chosen);
    setActivePage(
      chosen.kind === "glossary"
        ? "kamus"
        : chosen.kind === "decision"
          ? "putusan"
          : "perpustakaan",
    );
    setPaletteOpen(false);
  };

  const handleJumpToArticle = (articleId: number) => {
    setSelection({ kind: "article", id: articleId });
    setActivePage("perpustakaan");
  };

  const handleOpenRegulation = (regulationId: number) => {
    setSelection({ kind: "regulation", id: regulationId });
    setActivePage("perpustakaan");
  };

  const handleOpenBankPutusan = (decisionId?: number) => {
    setSelection(decisionId !== undefined ? { kind: "decision", id: decisionId } : null);
    setActivePage("putusan");
    setPaletteOpen(false);
  };

  const handleOnlineSearch = (query: string) => {
    setSelection(null);
    setOnlineAutoQuery(query);
    setActivePage("perpustakaan");
    setPaletteOpen(false);
  };

  const renderActivePage = () => {
    switch (activePage) {
      case "perpustakaan":
        return (
          <PerpustakaanPage
            dbStatus={dbStatus}
            selection={selection}
            onSelect={setSelection}
            onClearSelection={() => setSelection(null)}
            onOpenQuickGlossary={() => setQuickGlossaryOpen(true)}
            onNotify={setToast}
            onlineAutoQuery={onlineAutoQuery}
            onConsumedOnlineAutoQuery={() => setOnlineAutoQuery(null)}
            onOpenBankPutusan={handleOpenBankPutusan}
          />
        );
      case "putusan":
        return (
          <Suspense
            fallback={
              <div className="p-6 text-sm text-slate-500">
                Memuat Bank Putusan…
              </div>
            }
          >
            <BankPutusanPageLazy
              dbStatus={dbStatus}
              selection={selection}
              onClearSelection={() => setSelection(null)}
              onOpenRegulation={handleOpenRegulation}
              onJumpToArticle={handleJumpToArticle}
              onNotify={setToast}
            />
          </Suspense>
        );
      case "pdf-vault":
        return (
          <Suspense
            fallback={
              <div className="p-6 text-sm text-slate-500">
                Memuat halaman PDF Vault…
              </div>
            }
          >
            <PdfVaultPageLazy
              dbStatus={dbStatus}
              refreshKey={pdfImportKey}
              onNotify={setToast}
              onOpenRegulation={handleOpenRegulation}
            />
          </Suspense>
        );
      case "catatan":
        return (
          <CatatanKuliahPage
            dbStatus={dbStatus}
            onJumpToArticle={handleJumpToArticle}
            onNotify={setToast}
          />
        );
      case "kamus":
        return (
          <KamusPage
            dbStatus={dbStatus}
            selection={selection}
            onClearSelection={() => setSelection(null)}
            onNotify={setToast}
          />
        );
      case "folder":
        return (
          <CourseFoldersPage
            dbStatus={dbStatus}
            onOpenRegulation={handleOpenRegulation}
            onNotify={setToast}
          />
        );
      case "pengaturan":
        return (
          <SettingsPage
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenPdfVault={() => setActivePage("pdf-vault")}
            onNotify={setToast}
            uiScale={uiScale}
            onUiScaleChange={(value) =>
              setUiScale(clamp(value, UI_SCALE_MIN, UI_SCALE_MAX))
            }
            readerScale={readerScale}
            onReaderScaleChange={(value) =>
              setReaderScale(clamp(value, READER_SCALE_MIN, READER_SCALE_MAX))
            }
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-surface font-sans text-slate-900 dark:bg-dark-surface dark:text-slate-100">
      <TitleBar
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenPalette={() => setPaletteOpen(true)}
        uiScale={uiScale}
        onUiScaleChange={(value) =>
          setUiScale(clamp(value, UI_SCALE_MIN, UI_SCALE_MAX))
        }
        readerScale={readerScale}
        onReaderScaleChange={(value) =>
          setReaderScale(clamp(value, READER_SCALE_MIN, READER_SCALE_MAX))
        }
      />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          open={isSidebarOpen}
          activePage={activePage}
          onSelect={setActivePage}
          onToggle={() => setIsSidebarOpen((open) => !open)}
        />
        <main className="min-w-0 flex-1 overflow-y-auto">
          {renderActivePage()}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        dbReady={dbStatus === "ready"}
        onClose={() => setPaletteOpen(false)}
        onSelectResult={handlePaletteSelect}
        onOnlineSearch={handleOnlineSearch}
      />

      <QuickGlossaryDialog
        open={quickGlossaryOpen}
        onClose={() => setQuickGlossaryOpen(false)}
      />

      {/* Overlay drag-and-drop file PDF */}
      <AnimatePresence>
        {isDraggingFiles && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 p-8"
          >
            <div className="rounded-2xl border-2 border-dashed border-accent bg-card/95 px-8 py-6 text-center shadow-2xl dark:bg-dark-card">
              <p className="text-sm font-semibold">
                Lepaskan file .pdf di sini
              </p>
              <p className="mt-1 text-xs text-slate-500">
                File akan disalin ke BlawData/pdfs/ (PDF Vault).
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Toast ringkas */}
      <AnimatePresence>
        {toast && (
          <div className="pointer-events-none fixed bottom-6 left-1/2 z-[90] -translate-x-1/2">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              className="max-w-md rounded-xl border border-slate-200 bg-card px-4 py-2.5 text-sm shadow-xl dark:border-slate-700 dark:bg-dark-card"
            >
              {toast}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
