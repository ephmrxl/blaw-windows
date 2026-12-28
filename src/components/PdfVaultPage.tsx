import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Download, FolderOpen, RefreshCw, Sparkles, Trash2, Upload } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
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
  createRegulation,
  listRegulations,
  resetRegulationPdfByPath,
  updateRegulationPdf,
  type DbStatus,
  type Regulation,
} from "../lib/db";
import {
  deletePdfFile,
  downloadPdf,
  getPdfStorageStats,
  importPdfPaths,
  onDownloadProgress,
  type PdfDownloadProgress,
  type PdfStorageStats,
} from "../lib/pdf-storage";
import {
  deriveFileNameFromUrl,
  formatBytes,
  validatePdfUrl,
} from "../lib/pdf-utils";
import { DbNotice } from "./pages";
import { PdfViewerLazy } from "./lazyPdfViewer";
import { PdfParseDialog } from "./PdfParseDialog";

interface PdfVaultPageProps {
  dbStatus: DbStatus;
  refreshKey: number;
  onNotify?: (message: string) => void;
  onOpenRegulation?: (regulationId: number) => void;
}

// Default export untuk React.lazy (code-splitting halaman).
export default PdfVaultPage;

const FIELD_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const dateFormatter = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" });

export function PdfVaultPage({
  dbStatus,
  refreshKey,
  onNotify,
  onOpenRegulation,
}: PdfVaultPageProps) {
  const [stats, setStats] = useState<PdfStorageStats | null>(null);
  const [regulations, setRegulations] = useState<Regulation[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState(false);

  // Formulir unduhan URL.
  const [url, setUrl] = useState("");
  const [fileNameInput, setFileNameInput] = useState("");
  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [targetRegulationId, setTargetRegulationId] = useState<number | "">("");
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState("UU");
  const [newNumber, setNewNumber] = useState("");
  const [newYear, setNewYear] = useState(String(new Date().getFullYear()));
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<PdfDownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadDone, setDownloadDone] = useState<string | null>(null);

  // Impor file lokal.
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Viewer + penghapusan.
  const [openFilePath, setOpenFilePath] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<string[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [parseTarget, setParseTarget] = useState<{
    path: string;
    name: string;
    regulationId: number | null;
  } | null>(null);

  const refresh = useCallback(async () => {
    setLoadingData(true);
    try {
      const [statsResult, regulationResult] = await Promise.all([
        getPdfStorageStats(),
        listRegulations(),
      ]);
      setStats(statsResult);
      setRegulations(regulationResult);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void refresh();
  }, [dbStatus, refresh, refreshKey]);

  // Progres unduhan dari event Rust.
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

  const regulationByPdfPath = useMemo(() => {
    const map = new Map<string, Regulation>();
    for (const regulation of regulations) {
      if (regulation.local_pdf_path) {
        map.set(regulation.local_pdf_path, regulation);
      }
    }
    return map;
  }, [regulations]);

  const handleDownload = async () => {
    const validation = validatePdfUrl(url);
    if (!validation.ok) {
      setDownloadError(validation.error);
      return;
    }
    setDownloadError(null);
    setDownloadDone(null);

    let regulationId: number;
    if (targetMode === "existing") {
      if (targetRegulationId === "") {
        setDownloadError("Pilih peraturan tujuan, atau buat entri peraturan baru.");
        return;
      }
      regulationId = targetRegulationId;
    } else {
      if (!newTitle.trim()) {
        setDownloadError("Judul peraturan baru wajib diisi.");
        return;
      }
      const year = Number(newYear);
      if (!Number.isInteger(year) || year < 1900 || year > 2100) {
        setDownloadError("Tahun peraturan tidak valid (contoh: 2024).");
        return;
      }
      regulationId = await createRegulation({
        title: newTitle,
        type: newType,
        number: newNumber,
        year,
      });
    }

    setDownloading(true);
    setProgress(null);
    try {
      const result = await downloadPdf(
        validation.url,
        fileNameInput.trim() || deriveFileNameFromUrl(validation.url),
      );
      await updateRegulationPdf(regulationId, {
        pdf_url: validation.url,
        local_pdf_path: result.local_pdf_path,
        pdf_size_bytes: result.pdf_size_bytes,
      });
      setDownloadDone(
        `PDF tersimpan: ${result.file_name} (${formatBytes(result.pdf_size_bytes)})`,
      );
      setUrl("");
      setFileNameInput("");
      await refresh();
    } catch (error) {
      setDownloadError(String(error));
    } finally {
      setDownloading(false);
    }
  };

  const runImport = async (paths: string[]) => {
    const result = await importPdfPaths(paths);
    if (result.imported.length > 0) {
      setImportMessage(
        `${result.imported.length} PDF diimpor ke BlawData/pdfs/: ${result.imported.join(", ")}`,
      );
    }
    setImportError(result.errors.length > 0 ? result.errors.join("; ") : null);
    await refresh();
  };

  const handlePickFile = async () => {
    setImportError(null);
    setImportMessage(null);
    try {
      const selected = await open({
        multiple: true,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      await runImport(paths);
    } catch (error) {
      setImportError(String(error));
    }
  };

  const requestDelete = (paths: string[]) => {
    setDeleteTargets(paths);
    setDeleteError(null);
    setConfirmOpen(true);
  };

  const performDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    for (const path of deleteTargets) {
      try {
        await deletePdfFile(path);
        // Reset hanya kolom file di SQLite; teks pasal & relasi tetap utuh.
        await resetRegulationPdfByPath(path);
        if (openFilePath === path) setOpenFilePath(null);
      } catch (error) {
        setDeleteError(String(error));
      }
    }
    setDeleting(false);
    setConfirmOpen(false);
    setSelectedPaths(new Set());
    void refresh();
  };

  const toggleSelection = (path: string) => {
    setSelectedPaths((previous) => {
      const next = new Set(previous);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  if (dbStatus !== "ready") return <DbNotice dbStatus={dbStatus} />;
  if (loadError) {
    return (
      <div className="p-6 text-sm text-rose-500">
        Gagal memuat data penyimpanan PDF.
      </div>
    );
  }

  const files = stats?.files ?? [];

  return (
    <div className="flex flex-col gap-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold">PDF Vault</h1>
          <p className="max-w-2xl text-sm text-slate-500 dark:text-slate-400">
            Kelola naskah PDF resmi peraturan perundang-undangan di{" "}
            <code className="text-xs">BlawData/pdfs/</code>. Menghapus PDF hanya
            menghapus file fisik — teks pasal, relasi, catatan, dan highlight
            tetap utuh.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw /> Muat ulang
          </Button>
          {stats && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void revealItemInDir(stats.pdfs_dir).catch((error) =>
                  onNotify?.(`Gagal membuka folder di Explorer: ${String(error)}`),
                )
              }
              title="Buka folder pdfs di Explorer"
            >
              <FolderOpen /> Buka folder
            </Button>
          )}
        </div>
      </header>

      {/* Ringkasan penyimpanan */}
      <div className="flex flex-wrap gap-3">
        <div className="rounded-2xl border border-slate-200/70 bg-card px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-dark-card">
          <p className="text-xs text-slate-500">Total ukuran folder</p>
          <p className="text-lg font-bold tabular-nums">
            {stats ? formatBytes(stats.total_bytes) : "…"}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/70 bg-card px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-dark-card">
          <p className="text-xs text-slate-500">PDF tersimpan</p>
          <p className="text-lg font-bold tabular-nums">
            {stats ? stats.file_count : "…"}
          </p>
        </div>
      </div>

      {/* Unduh dari URL + impor file */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-200/70 bg-card p-4 shadow-sm dark:border-slate-800 dark:bg-dark-card">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Download className="h-4 w-4 text-primary" /> Unduh PDF dari URL
          </h2>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              URL PDF (http/https)
            </span>
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://jdih.example.cn/uu-ite-11-2008.pdf"
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Nama file (opsional)
            </span>
            <input
              value={fileNameInput}
              onChange={(event) => setFileNameInput(event.target.value)}
              placeholder="Kosongkan = ambil dari URL (tersanitasi)"
              className={FIELD_CLASS}
            />
          </label>

          <div className="flex gap-2">
            <Button
              variant={targetMode === "existing" ? "default" : "outline"}
              size="sm"
              onClick={() => setTargetMode("existing")}
            >
              Peraturan ada di database
            </Button>
            <Button
              variant={targetMode === "new" ? "default" : "outline"}
              size="sm"
              onClick={() => setTargetMode("new")}
            >
              Buat entri baru
            </Button>
          </div>

          {targetMode === "existing" ? (
            <select
              value={targetRegulationId}
              onChange={(event) =>
                setTargetRegulationId(
                  event.target.value === "" ? "" : Number(event.target.value),
                )
              }
              className={FIELD_CLASS}
              aria-label="Peraturan tujuan"
            >
              <option value="">— Pilih peraturan tujuan —</option>
              {regulations.map((regulation) => (
                <option key={regulation.id} value={regulation.id}>
                  {regulation.title}
                </option>
              ))}
            </select>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Judul peraturan *
                </span>
                <input
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  placeholder="Undang-Undang Nomor … Tahun … tentang …"
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Jenis (default UU)
                </span>
                <input
                  value={newType}
                  onChange={(event) => setNewType(event.target.value)}
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Nomor
                </span>
                <input
                  value={newNumber}
                  onChange={(event) => setNewNumber(event.target.value)}
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Tahun *
                </span>
                <input
                  value={newYear}
                  onChange={(event) => setNewYear(event.target.value)}
                  inputMode="numeric"
                  className={FIELD_CLASS}
                />
              </label>
            </div>
          )}

          <Button onClick={() => void handleDownload()} disabled={downloading}>
            {downloading ? "Mengunduh…" : "Unduh & tautkan"}
          </Button>

          {downloading && (
            <div className="flex flex-col gap-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-full rounded-full bg-primary ${
                    progress?.total_bytes ? "" : "animate-pulse"
                  }`}
                  style={{
                    width: progress?.total_bytes
                      ? `${Math.min(100, (progress.received_bytes / progress.total_bytes) * 100)}%`
                      : "40%",
                  }}
                />
              </div>
              <p className="text-xs text-slate-500">
                {progress?.total_bytes
                  ? `${formatBytes(progress.received_bytes)} / ${formatBytes(progress.total_bytes)} — ${progress.file_name}`
                  : `${formatBytes(progress?.received_bytes ?? 0)} diunduh…`}
              </p>
            </div>
          )}
          {downloadError && (
            <p role="alert" className="text-xs font-medium text-rose-500">
              {downloadError}
            </p>
          )}
          {downloadDone && (
            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              {downloadDone}
            </p>
          )}
        </section>

        <section className="flex flex-col gap-3 rounded-2xl border border-slate-200/70 bg-card p-4 shadow-sm dark:border-slate-800 dark:bg-dark-card">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Upload className="h-4 w-4 text-primary" /> Impor file lokal
          </h2>
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
            <Upload className="h-8 w-8 text-slate-400" />
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Seret &amp; lepas file .pdf ke jendela aplikasi kapan saja, atau
              pilih file dari perangkat. File disalin ke{" "}
              <code className="text-[0.65rem]">BlawData/pdfs/</code> dengan nama
              yang sudah tersanitasi.
            </p>
            <Button variant="outline" size="sm" onClick={() => void handlePickFile()}>
              Pilih file PDF…
            </Button>
          </div>
          {importMessage && (
            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              {importMessage}
            </p>
          )}
          {importError && (
            <p role="alert" className="text-xs font-medium text-rose-500">
              {importError}
            </p>
          )}
        </section>
      </div>

      {/* Viewer PDF */}
      {openFilePath && (
        <section className="overflow-hidden rounded-2xl border border-slate-200/70 bg-card shadow-sm dark:border-slate-800 dark:bg-dark-card">
          <div className="h-[40rem]">
            <Suspense
              fallback={
                <div className="p-6 text-sm text-slate-500">Memuat viewer PDF…</div>
              }
            >
              <PdfViewerLazy
                filePath={openFilePath}
                title={openFilePath.split(/[\\/]/).pop()}
                onClose={() => setOpenFilePath(null)}
              />
            </Suspense>
          </div>
        </section>
      )}

      {/* Daftar file + aksi massal */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            File PDF tersimpan{" "}
            <span className="font-normal text-slate-400">({files.length})</span>
          </h2>
          {selectedPaths.size > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => requestDelete([...selectedPaths])}
            >
              <Trash2 /> Hapus {selectedPaths.size} terpilih
            </Button>
          )}
        </div>

        {loadingData && !stats ? (
          <p className="text-sm text-slate-500">Memuat daftar file…</p>
        ) : files.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
            Belum ada PDF tersimpan. Unduh dari URL atau impor file lokal di
            atas.
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {files.map((file) => {
              const linked = regulationByPdfPath.get(file.local_pdf_path);
              return (
                <li
                  key={file.local_pdf_path}
                  className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/70 bg-card p-3 shadow-sm dark:border-slate-800 dark:bg-dark-card"
                >
                  <input
                    type="checkbox"
                    checked={selectedPaths.has(file.local_pdf_path)}
                    onChange={() => toggleSelection(file.local_pdf_path)}
                    aria-label={`Pilih ${file.file_name}`}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file.file_name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formatBytes(file.size_bytes)} ·{" "}
                      {dateFormatter.format(new Date(file.modified_unix * 1000))} ·{" "}
                      {linked ? (
                        <>
                          Tertaut ke{" "}
                          <span className="font-medium text-slate-600 dark:text-slate-300">
                            {linked.title}
                          </span>
                        </>
                      ) : (
                        "Tidak tertaut ke peraturan"
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      title="Parse teks PDF menjadi daftar pasal"
                      onClick={() =>
                        setParseTarget({
                          path: file.local_pdf_path,
                          name: file.file_name,
                          regulationId: linked?.id ?? null,
                        })
                      }
                    >
                      <Sparkles /> Parse ke Pasal
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setOpenFilePath(file.local_pdf_path)}
                    >
                      Buka
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="Tampilkan di Explorer"
                      onClick={() =>
                        void revealItemInDir(file.local_pdf_path).catch((error) =>
                          onNotify?.(
                            `Gagal menampilkan file di Explorer: ${String(error)}`,
                          ),
                        )
                      }
                    >
                      <FolderOpen /> Explorer
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      title="Hapus PDF"
                      onClick={() => requestDelete([file.local_pdf_path])}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Dialog konfirmasi hapus */}
      <Dialog open={confirmOpen} onOpenChange={(next) => !next && setConfirmOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Hapus PDF?</DialogTitle>
            <DialogDescription>
              {deleteTargets.length === 1
                ? "File fisik akan dihapus dari BlawData/pdfs/ dan tautan di database direset. Teks pasal, relasi, catatan, dan highlight TETAP utuh."
                : `${deleteTargets.length} file fisik akan dihapus dari BlawData/pdfs/ dan tautan di database direset. Teks pasal, relasi, catatan, dan highlight TETAP utuh.`}
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="text-xs font-medium text-rose-500">
              {deleteError}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={deleting}
            >
              Batal
            </Button>
            <Button
              variant="destructive"
              onClick={() => void performDelete()}
              disabled={deleting}
            >
              {deleting ? "Menghapus…" : "Hapus PDF"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Import & Parse PDF ke Pasal */}
      <PdfParseDialog
        open={parseTarget !== null}
        filePath={parseTarget?.path ?? null}
        fileName={parseTarget?.name}
        regulations={regulations}
        defaultRegulationId={parseTarget?.regulationId ?? null}
        onClose={() => setParseTarget(null)}
        onSaved={(message, regId) => {
          onNotify?.(message);
          void refresh();
          onOpenRegulation?.(regId);
        }}
      />
    </div>
  );
}
