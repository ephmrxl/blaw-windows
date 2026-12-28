import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  Download,
  Plus,
  ScanLine,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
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
  getRegulationArticleSafetyStats,
  isTauriRuntime,
  saveParsedArticles,
  type ArticleSafetyStats,
  type Regulation,
  type SaveParsedMode,
} from "../lib/db";
import {
  analyzeParsedArticles,
  assessTextLayerQuality,
  normalizeArticleKey,
  parseIndonesianRegulationPages,
  type ParseQualityIssue,
  type ParsedArticle,
} from "../lib/legal-parser";
import { formatBytes, isLikelyScannedPdf } from "../lib/pdf-utils";
import {
  downloadOcrLangPack,
  getOcrLangStatus,
  type OcrLangStatus,
} from "../lib/ocr";
import type { OcrProgressInfo } from "../lib/ocr-extract";

interface PdfParseDialogProps {
  open: boolean;
  filePath: string | null;
  fileName?: string;
  regulations: Regulation[];
  defaultRegulationId?: number | null;
  onClose: () => void;
  onSaved: (message: string, regulationId: number) => void;
}

interface EditableParsedArticle extends ParsedArticle {
  draftId: string;
}

type ParseStage = "idle" | "extracting" | "ocr-setup" | "ocr" | "preview" | "error";

const FIELD_CLASS =
  "w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function PdfParseDialog({
  open,
  filePath,
  fileName,
  regulations,
  defaultRegulationId = null,
  onClose,
  onSaved,
}: PdfParseDialogProps) {
  const reduceMotion = useReducedMotion();
  const [stage, setStage] = useState<ParseStage>("idle");
  const [progressText, setProgressText] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);

  const [items, setItems] = useState<EditableParsedArticle[]>([]);
  const [generalExplanation, setGeneralExplanation] = useState<string | null>(null);
  const [removedHeaders, setRemovedHeaders] = useState<string[]>([]);
  const [chapterCount, setChapterCount] = useState(0);
  const [explanationKeys, setExplanationKeys] = useState<string[]>([]);

  // Deteksi PDF hasil scan + state OCR.
  const [pageCount, setPageCount] = useState(0);
  const [looksScanned, setLooksScanned] = useState(false);
  const [ocrRangeStart, setOcrRangeStart] = useState("1");
  const [ocrRangeEnd, setOcrRangeEnd] = useState("1");
  const [ocrLang, setOcrLang] = useState<OcrLangStatus | null>(null);
  const [ocrLangLoading, setOcrLangLoading] = useState(false);
  const [ocrLangError, setOcrLangError] = useState<string | null>(null);
  const [downloadingLang, setDownloadingLang] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressInfo | null>(null);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrDoneInfo, setOcrDoneInfo] = useState<string | null>(null);
  const ocrCancelledRef = useRef(false);
  const ocrCancelFnRef = useRef<(() => void) | null>(null);

  // Quality Check Parser.
  const [highlightedDraftId, setHighlightedDraftId] = useState<string | null>(null);
  const [issueNotice, setIssueNotice] = useState<string | null>(null);
  const [qualityAssessment, setQualityAssessment] = useState<{
    qualityScore: number;
    anomalyRatio: number;
    warningMessage: string | null;
    problematicKeys: string[];
  } | null>(null);

  const [targetRegulationId, setTargetRegulationId] = useState<number | "">(
    defaultRegulationId ?? "",
  );
  const [saveMode, setSaveMode] = useState<SaveParsedMode>("append");
  const [safetyStats, setSafetyStats] = useState<ArticleSafetyStats | null>(null);
  const [saving, setSaving] = useState(false);

  // Ref agar perubahan props `regulations`/`defaultRegulationId` dari parent
  // tidak memicu ulang ekstraksi/OCR yang sedang berjalan.
  const defaultRegulationIdRef = useRef(defaultRegulationId);
  const regulationsRef = useRef(regulations);
  useEffect(() => {
    defaultRegulationIdRef.current = defaultRegulationId;
    regulationsRef.current = regulations;
  }, [defaultRegulationId, regulations]);

  const refreshOcrLang = useCallback(async () => {
    if (!isTauriRuntime()) {
      setOcrLangError("Fitur OCR memerlukan aplikasi desktop Tauri.");
      return;
    }
    setOcrLangLoading(true);
    setOcrLangError(null);
    try {
      const status = await getOcrLangStatus();
      setOcrLang(status);
    } catch (error) {
      setOcrLangError(String(error));
    } finally {
      setOcrLangLoading(false);
    }
  }, []);

  // Muat status paket bahasa OCR saat dialog dibuka.
  useEffect(() => {
    if (!open) return;
    void refreshOcrLang();
  }, [open, filePath, refreshOcrLang]);

  // Ekstrak & parse otomatis saat dialog dibuka.
  useEffect(() => {
    if (!open || !filePath) return;
    let cancelled = false;
    ocrCancelledRef.current = false;
    ocrCancelFnRef.current = null;
    setStage("extracting");
    setErrorText(null);
    setProgressText("Membaca berkas PDF lokal dari BlawData/pdfs/…");
    setTargetRegulationId(
      defaultRegulationIdRef.current ?? regulationsRef.current[0]?.id ?? "",
    );
    setSaveMode("append");
    setItems([]);
    setGeneralExplanation(null);
    setRemovedHeaders([]);
    setChapterCount(0);
    setExplanationKeys([]);
    setLooksScanned(false);
    setPageCount(0);
    setOcrError(null);
    setOcrDoneInfo(null);
    setOcrProgress(null);
    setOcrRunning(false);
    setIssueNotice(null);
    setHighlightedDraftId(null);

    void (async () => {
      try {
        // Impor dinamis agar pdfjs-dist tetap di luar chunk utama.
        const { extractTextPagesFromLocalPdf } = await import("../lib/pdf-extract");
        const extracted = await extractTextPagesFromLocalPdf(
          filePath,
          (current, total) => {
            if (!cancelled) {
              setProgressText(`Mengekstrak halaman ${current} dari ${total}…`);
            }
          },
        );
        if (cancelled) return;
        const parsed = parseIndonesianRegulationPages(extracted.pages);
        // Assess text layer quality for OCR damage detection.
        const quality = assessTextLayerQuality(parsed.articles, [extracted.pageCount]);
        setItems(
          parsed.articles.map((article, index) => ({
            ...article,
            draftId: `parsed-${Date.now()}-${index}`,
          })),
        );
        setGeneralExplanation(parsed.generalExplanation);
        setRemovedHeaders(parsed.removedHeadersFooters);
        setChapterCount(parsed.chapterCount);
        setExplanationKeys(parsed.explanationKeys);
        setPageCount(extracted.pageCount);
        setOcrRangeStart("1");
        setOcrRangeEnd(String(Math.max(1, extracted.pageCount)));
        const scanned = isLikelyScannedPdf(extracted.pages, extracted.pageCount);
        // Tampilkan peringatan kalau text layer terdeteksi rusak (skor < 70) atau tampak scan.
        setLooksScanned(scanned || quality.qualityScore < 70);
        setStage(
          scanned && quality.qualityScore < 70
            ? "quality-warning"
            : scanned
              ? "ocr-setup"
              : "preview",
        );
        setQualityAssessment(quality);
      } catch (error) {
        if (!cancelled) {
          setErrorText(String(error));
          setStage("error");
        }
      }
    })();

    return () => {
      cancelled = true;
      // Batalkan OCR yang masih berjalan bila dialog ditutup / file berganti.
      ocrCancelledRef.current = true;
      ocrCancelFnRef.current?.();
    };
  }, [open, filePath]);

  // Ambil statistik keamanan (anotasi & relasi perubahan) untuk peraturan target.
  useEffect(() => {
    if (!open || targetRegulationId === "") {
      setSafetyStats(null);
      return;
    }
    let cancelled = false;
    getRegulationArticleSafetyStats(targetRegulationId)
      .then((stats) => {
        if (!cancelled) setSafetyStats(stats);
      })
      .catch(() => {
        if (!cancelled) setSafetyStats(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, targetRegulationId]);

  // Quality Check Parser dihitung ulang setiap item disunting/dihapus.
  const qualityReport = useMemo(
    () => analyzeParsedArticles(items, { explanationKeys }),
    [items, explanationKeys],
  );

  const updateItem = (
    draftId: string,
    patch: Partial<EditableParsedArticle>,
  ) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.draftId !== draftId) return item;
        const next = { ...item, ...patch };
        if (patch.article_number !== undefined) {
          next.article_key = normalizeArticleKey(patch.article_number);
        }
        return next;
      }),
    );
  };

  const removeItem = (draftId: string) => {
    setItems((prev) => prev.filter((item) => item.draftId !== draftId));
  };

  const addManualArticle = () => {
    setItems((prev) => [
      ...prev,
      {
        draftId: `manual-${Date.now()}`,
        article_number: `Pasal ${prev.length + 1}`,
        article_key: String(prev.length + 1),
        chapter: null,
        section: null,
        content: "",
        explanation: null,
        ayatCount: 0,
      },
    ]);
  };

  const handleIssueClick = (issue: ParseQualityIssue) => {
    const focusKey = issue.focusArticleKey ?? issue.articleKey;
    if (!focusKey) {
      setIssueNotice(issue.message);
      return;
    }
    const target = items.find(
      (item) =>
        normalizeArticleKey(item.article_key || item.article_number) === focusKey,
    );
    if (!target) {
      setIssueNotice(
        `Tidak ada item Pasal ${focusKey} di pratinjau — pasal ini kemungkinan memang hilang dari batang tubuh. Tambahkan pasal manual bila perlu.`,
      );
      return;
    }
    setIssueNotice(null);
    setHighlightedDraftId(target.draftId);
    window.requestAnimationFrame(() => {
      document
        .getElementById(`parse-item-${target.draftId}`)
        ?.scrollIntoView({
          behavior: reduceMotion ? "auto" : "smooth",
          block: "center",
        });
    });
    window.setTimeout(() => {
      setHighlightedDraftId((current) =>
        current === target.draftId ? null : current,
      );
    }, 2800);
  };

  const parseOcrRange = ():
    | { ok: true; from: number; to: number }
    | { ok: false; error: string } => {
    const from = Number(ocrRangeStart);
    const to = Number(ocrRangeEnd);
    if (!Number.isInteger(from) || !Number.isInteger(to)) {
      return { ok: false, error: "Rentang halaman harus berupa angka bulat." };
    }
    if (pageCount > 0 && (from < 1 || to > pageCount)) {
      return {
        ok: false,
        error: `Rentang halaman harus di antara 1 dan ${pageCount}.`,
      };
    }
    if (from > to) {
      return {
        ok: false,
        error: "Halaman awal tidak boleh lebih besar dari halaman akhir.",
      };
    }
    return { ok: true, from, to };
  };

  const handleDownloadLang = async () => {
    if (!isTauriRuntime()) {
      setOcrLangError("Fitur OCR memerlukan aplikasi desktop Tauri.");
      return;
    }
    setDownloadingLang(true);
    setOcrLangError(null);
    try {
      const status = await downloadOcrLangPack();
      setOcrLang(status);
    } catch (error) {
      setOcrLangError(String(error));
    } finally {
      setDownloadingLang(false);
    }
  };

  const handleStartOcr = async () => {
    if (!filePath) return;
    setOcrError(null);
    const range = parseOcrRange();
    if (!range.ok) {
      setOcrError(range.error);
      return;
    }
    if (!ocrLang?.exists) {
      setOcrError(
        "Paket bahasa OCR Indonesia belum tersedia. Unduh terlebih dahulu sebelum menjalankan OCR.",
      );
      return;
    }

    ocrCancelledRef.current = false;
    ocrCancelFnRef.current = null;
    setOcrRunning(true);
    setOcrDoneInfo(null);
    setOcrProgress({
      currentPage: 0,
      totalPages: range.to - range.from + 1,
      pageNumber: range.from,
      stage: "Menyiapkan mesin OCR offline…",
    });
    setStage("ocr");

    try {
      const ocrModule = await import("../lib/ocr-extract");
      const result = await ocrModule.ocrPdfPagesFromLocalPdf(filePath, {
        fromPage: range.from,
        toPage: range.to,
        onProgress: (progress) => {
          if (!ocrCancelledRef.current) setOcrProgress(progress);
        },
        isCancelled: () => ocrCancelledRef.current,
        onCancelReady: (cancel) => {
          ocrCancelFnRef.current = cancel;
          if (ocrCancelledRef.current) cancel();
        },
      });
      if (ocrCancelledRef.current) return;

      const parsed = parseIndonesianRegulationPages(result.pages);
      setItems(
        parsed.articles.map((article, index) => ({
          ...article,
          draftId: `ocr-${Date.now()}-${index}`,
        })),
      );
      setGeneralExplanation(parsed.generalExplanation);
      setRemovedHeaders(parsed.removedHeadersFooters);
      setChapterCount(parsed.chapterCount);
      setExplanationKeys(parsed.explanationKeys);
      setOcrDoneInfo(
        `${result.processedPages} halaman (${range.from}–${range.to}) berhasil dikenali dengan OCR offline.`,
      );
      if (parsed.articles.length === 0) {
        setOcrError(
          "OCR selesai, tetapi tidak ada pola 'Pasal …' yang terdeteksi. Periksa kualitas pindaian, coba rentang lain, atau tambah pasal manual.",
        );
      }
      setStage("preview");
    } catch (error) {
      const isCancel =
        ocrCancelledRef.current ||
        (error instanceof Error && error.name === "OcrCancelledError");
      setOcrError(
        isCancel
          ? "OCR dibatalkan. Pratinjau sebelumnya tidak diubah."
          : `Gagal menjalankan OCR: ${String(error)}`,
      );
      setStage("ocr-setup");
    } finally {
      setOcrRunning(false);
      ocrCancelFnRef.current = null;
    }
  };

  const handleCancelOcr = () => {
    ocrCancelledRef.current = true;
    setOcrProgress((previous) =>
      previous ? { ...previous, stage: "Membatalkan OCR…" } : previous,
    );
    ocrCancelFnRef.current?.();
  };

  const handleSave = async () => {
    if (targetRegulationId === "") {
      setErrorText("Pilih peraturan tujuan terlebih dahulu.");
      return;
    }
    // Jika kualitas text layer terdeteksi rusak, jangan menyimpan diam-diam.
    if (qualityAssessment && qualityAssessment.qualityScore < 50) {
      setErrorText(
        `Tidak dapat menyimpan hasil parse dengan kualitas rendah (skor ${qualityAssessment.qualityScore}). ` +
          `Teks kemungkinan besar rusak OCR. Jalankan OCR ulang atau cari PDF lebih bersih terlebih dahulu.`,
      );
      return;
    }
    const validItems = items.filter(
      (item) => item.article_number.trim() && item.content.trim(),
    );
    if (validItems.length === 0) {
      setErrorText("Tidak ada pasal valid yang siap disimpan.");
      return;
    }
    setSaving(true);
    setErrorText(null);
    try {
      const result = await saveParsedArticles(
        targetRegulationId,
        validItems.map((item) => ({
          chapter: item.chapter,
          section: item.section,
          article_number: item.article_number,
          content: item.content,
          explanation: item.explanation,
          status: "Berlaku",
        })),
        saveMode,
      );
      const summary =
        saveMode === "append"
          ? `${result.inserted} pasal baru ditambahkan & terindeks FTS5.`
          : `${result.inserted} pasal disimpan (${result.deleted} pasal lama tanpa anotasi diganti, ${result.keptProtected} pasal beranotasi/relasi dipertahankan).`;
      onSaved(summary, targetRegulationId);
      onClose();
    } catch (error) {
      setErrorText(`Gagal menyimpan hasil parse: ${String(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const linkedCount = items.filter((item) => item.explanation?.trim()).length;
  const ocrTotalPages = Math.max(0, ocrProgress?.totalPages ?? 0);
  const ocrProgressPercent =
    ocrTotalPages > 0 && ocrProgress
      ? Math.min(100, Math.round((ocrProgress.currentPage / ocrTotalPages) * 100))
      : 0;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Import &amp; Parse PDF ke Pasal
          </DialogTitle>
          <DialogDescription>
            {fileName
              ? `Mengekstrak struktur hukum dari ${fileName} (worker pdf.js lokal; OCR offline opsional untuk PDF scan).`
              : "Pratinjau, sunting, dan simpan hasil pemotongan pasal ke SQLite + FTS5."}
          </DialogDescription>
        </DialogHeader>

        {stage === "extracting" && (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <div className="h-2 w-64 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {progressText}
            </p>
          </div>
        )}

        {stage === "error" && (
          <div className="rounded-xl border border-rose-300/60 bg-rose-50/70 p-4 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            Gagal mengekstrak teks PDF: {errorText}
          </div>
        )}

        {stage === "ocr-setup" && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
            <div className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 text-xs dark:border-amber-500/30 dark:bg-amber-500/10">
              <ScanLine className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="leading-relaxed text-amber-800 dark:text-amber-200">
                <p className="font-semibold">
                  PDF ini tampak berupa hasil scan (gambar). Gunakan OCR untuk
                  membaca teksnya.
                </p>
                <p className="mt-0.5">
                  Terdeteksi {pageCount} halaman dengan rata-rata teks sangat minim.
                  OCR berjalan 100% lokal di perangkat (tanpa mengirim halaman ke
                  internet) — hanya paket bahasa Indonesia yang diunduh sekali bila
                  belum tersedia.
                </p>
              </div>
            </div>

            {/* Status paket bahasa OCR */}
            <div
              className={`rounded-xl border p-3 text-xs ${
                ocrLang?.exists
                  ? "border-emerald-300/60 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10"
                  : "border-slate-200/70 bg-card dark:border-slate-800 dark:bg-dark-card"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">
                    Paket Bahasa OCR Indonesia{" "}
                    <code className="text-[0.68rem] font-normal">
                      tessdata/ind.traineddata
                    </code>
                  </p>
                  {ocrLangLoading ? (
                    <p className="mt-0.5 text-slate-500">
                      Memeriksa ketersediaan paket bahasa…
                    </p>
                  ) : ocrLang?.exists ? (
                    <p className="mt-0.5 text-emerald-700 dark:text-emerald-300">
                      Tersedia di perangkat ({formatBytes(ocrLang.size_bytes)}) —
                      siap dipakai 100% offline.
                    </p>
                  ) : (
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Belum tersedia. Unduh sekali (± 1,1 MB) agar OCR berikutnya
                      berjalan tanpa internet.
                    </p>
                  )}
                </div>
                {!ocrLang?.exists && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={downloadingLang || ocrLangLoading}
                    onClick={() => void handleDownloadLang()}
                  >
                    <Download />
                    {downloadingLang
                      ? "Mengunduh paket bahasa…"
                      : "Unduh Paket Bahasa OCR Indonesia"}
                  </Button>
                )}
                {ocrLang?.exists && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={downloadingLang}
                    onClick={() => void handleDownloadLang()}
                    title="Unduh ulang paket bahasa OCR"
                  >
                    {downloadingLang ? "Memperbarui…" : "Perbarui paket"}
                  </Button>
                )}
              </div>
              {ocrLang && (
                <p className="mt-1.5 break-all font-mono text-[0.65rem] text-slate-400">
                  {ocrLang.path}
                </p>
              )}
              {ocrLangError && (
                <p role="alert" className="mt-1.5 text-[0.7rem] font-medium text-rose-500">
                  {ocrLangError}
                </p>
              )}
            </div>

            {/* Pilihan rentang halaman */}
            <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200/70 bg-card p-3 text-xs dark:border-slate-800 dark:bg-dark-card">
              <label className="flex flex-col gap-1 font-medium text-slate-600 dark:text-slate-300">
                Dari halaman
                <input
                  value={ocrRangeStart}
                  onChange={(event) => setOcrRangeStart(event.target.value)}
                  inputMode="numeric"
                  aria-label="Halaman awal OCR"
                  className="h-8 w-20 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </label>
              <label className="flex flex-col gap-1 font-medium text-slate-600 dark:text-slate-300">
                Sampai halaman
                <input
                  value={ocrRangeEnd}
                  onChange={(event) => setOcrRangeEnd(event.target.value)}
                  inputMode="numeric"
                  aria-label="Halaman akhir OCR"
                  className="h-8 w-20 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </label>
              <span className="pb-1.5 text-[0.68rem] text-slate-500 dark:text-slate-400">
                Total {pageCount} halaman. Pilih rentang yang dibutuhkan agar OCR
                PDF tebal tidak memakan waktu lama.
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setOcrRangeStart("1");
                  setOcrRangeEnd(String(Math.max(1, pageCount)));
                }}
              >
                Semua halaman
              </Button>
            </div>

            {ocrError && (
              <p role="alert" className="text-xs font-medium text-rose-500">
                {ocrError}
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setStage("preview")}
              >
                Lewati &amp; lanjut ke pratinjau
              </Button>
              <Button
                size="sm"
                disabled={!ocrLang?.exists || ocrRunning}
                onClick={() => void handleStartOcr()}
              >
                <ScanLine /> Jalankan OCR
              </Button>
            </div>
          </div>
        )}

        {stage === "ocr" && (
          <div className="flex flex-col items-center gap-4 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <ScanLine className="h-6 w-6 animate-pulse" />
            </div>
            <div className="w-full max-w-md">
              <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
                <span>
                  {ocrProgress && ocrProgress.totalPages > 0
                    ? `Halaman ${Math.max(1, ocrProgress.currentPage)} dari ${ocrProgress.totalPages}`
                    : "Menyiapkan OCR…"}
                </span>
                <span>{ocrProgressPercent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className={`h-full rounded-full bg-primary transition-all ${
                    ocrProgressPercent === 0 ? "animate-pulse" : ""
                  }`}
                  style={{ width: `${Math.max(4, ocrProgressPercent)}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                {ocrProgress?.stage ?? "Memproses OCR…"}
              </p>
              <p className="mt-1 text-[0.68rem] text-slate-400">
                Halaman sedang dikenali lokal dengan tesseract.js (bahasa
                Indonesia). Anda dapat membatalkan kapan saja.
              </p>
            </div>
            <Button variant="destructive" size="sm" onClick={handleCancelOcr}>
              <X /> Batal
            </Button>
          </div>
        )}

        {stage === "preview" && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
            {/* Banner OCR bila PDF tampak hasil scan / sudah di-OCR */}
            {looksScanned && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 text-xs dark:border-amber-500/30 dark:bg-amber-500/10">
                <p className="flex items-start gap-2 leading-relaxed text-amber-800 dark:text-amber-200">
                  <ScanLine className="mt-0.5 h-4 w-4 shrink-0" />
                  PDF ini tampak berupa hasil scan (gambar). Gunakan OCR untuk
                  membaca teksnya bila pratinjau di bawah belum lengkap.
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setOcrError(null);
                    setStage("ocr-setup");
                  }}
                >
                  <ScanLine />
                  {ocrDoneInfo ? "Jalankan OCR Lagi" : "Gunakan OCR"}
                </Button>
              </div>
            )}
            {ocrDoneInfo && (
              <p className="rounded-xl border border-emerald-300/60 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                {ocrDoneInfo}
              </p>
            )}

            {/* Banner kualitas text layer OCR rusak */}
            {qualityAssessment && qualityAssessment.warningMessage && (
              <div className="rounded-xl border border-rose-300/60 bg-rose-50/70 p-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                <p className="mb-1.5 font-medium">
                  {qualityAssessment.warningMessage}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setOcrError(null);
                      setStage("ocr-setup");
                    }}
                  >
                    <ScanLine /> Jalankan OCR Lagi
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      // Arahkan ke sumber resmi lainnya
                      window.open(
                        "https://peraturan.go.id",
                        "_blank",
                      );
                    }}
                  >
                    Cari di peraturan.go.id
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      // Arahkan ke BPK
                      window.open(
                        "https://peraturan.bpk.go.id",
                        "_blank",
                      );
                    }}
                  >
                    Cari di BPK
                  </Button>
                </div>
              </div>
            )}

            {/* Quality Check Parser (Detektor "Pasal Bolong") */}
            {items.length === 0 ? (
              <div className="rounded-xl border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                Tidak ada pasal yang terdeteksi dari teks PDF ini. Coba{" "}
                <button
                  type="button"
                  onClick={() => setStage("ocr-setup")}
                  className="font-semibold underline underline-offset-2"
                >
                  jalankan OCR
                </button>{" "}
                untuk PDF hasil scan, atau tambahkan pasal manual di bawah.
              </div>
            ) : qualityReport.ok ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-300/60 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Kualitas parse baik — tidak ditemukan pasal bolong, duplikasi,
                atau teks terpotong.
              </div>
            ) : (
              <div className="rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  <TriangleAlert className="h-4 w-4 shrink-0" />
                  Peringatan kualitas parse ({qualityReport.issues.length}) — klik
                  untuk menyorot item terkait
                </p>
                <ul className="flex flex-col gap-1">
                  {qualityReport.issues.map((issue) => (
                    <li key={issue.id}>
                      <button
                        type="button"
                        onClick={() => handleIssueClick(issue)}
                        className={`flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left text-[0.7rem] leading-relaxed transition-colors ${
                          issue.severity === "error"
                            ? "border-rose-300/60 bg-rose-50/70 text-rose-800 hover:bg-rose-100/80 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                            : "border-amber-300/60 bg-amber-100/40 text-amber-800 hover:bg-amber-100/70 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                        }`}
                      >
                        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{issue.message}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {issueNotice && (
                  <p className="mt-1.5 rounded-lg bg-white/60 px-2 py-1.5 text-[0.68rem] text-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
                    {issueNotice}
                  </p>
                )}
              </div>
            )}

            {/* Ringkasan & target simpan */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/70 bg-muted/40 p-3 text-xs dark:border-slate-800">
              <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary">
                {items.length} pasal
              </span>
              <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 font-medium dark:bg-slate-800">
                {chapterCount} BAB
              </span>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                {linkedCount} penjelasan tertaut
              </span>
              {removedHeaders.length > 0 && (
                <span className="text-slate-500">
                  {removedHeaders.length} pola header/footer/nomor halaman dibersihkan
                </span>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Peraturan tujuan
                <select
                  value={targetRegulationId}
                  onChange={(event) =>
                    setTargetRegulationId(
                      event.target.value === "" ? "" : Number(event.target.value),
                    )
                  }
                  className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <option value="">— Pilih peraturan —</option>
                  {regulations.map((reg) => (
                    <option key={reg.id} value={reg.id}>
                      {reg.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Mode simpan
                <select
                  value={saveMode}
                  onChange={(event) =>
                    setSaveMode(event.target.value as SaveParsedMode)
                  }
                  className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <option value="append">Tambah pasal baru (pertahankan semua pasal lama)</option>
                  <option value="replace-unannotated">
                    Ganti pasal yang belum dianotasi / belum bertaut perubahan
                  </option>
                </select>
              </label>
            </div>

            {safetyStats && safetyStats.totalArticles > 0 && (
              <div
                className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                  safetyStats.protectedCount > 0
                    ? "border-amber-300/70 bg-amber-50/70 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                    : "border-slate-200/70 bg-slate-50/70 text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300"
                }`}
              >
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="leading-relaxed">
                  Peraturan tujuan sudah memiliki{" "}
                  <strong>{safetyStats.totalArticles} pasal</strong>
                  {safetyStats.protectedCount > 0 ? (
                    <>
                      , termasuk{" "}
                      <strong>
                        {safetyStats.annotatedCount} pasal beranotasi
                      </strong>{" "}
                      dan{" "}
                      <strong>
                        {safetyStats.amendedCount} pasal tertaut relasi perubahan
                      </strong>
                      . Mode &ldquo;Ganti pasal yang belum dianotasi&rdquo; akan
                      mempertahankan seluruh pasal tersebut agar catatan dan diff
                      tetap aman.
                    </>
                  ) : (
                    " (belum ada anotasi maupun relasi perubahan)."
                  )}
                </p>
              </div>
            )}

            {generalExplanation && (
              <details className="rounded-xl border border-slate-200/70 bg-card px-3 py-2 text-xs dark:border-slate-800 dark:bg-dark-card">
                <summary className="cursor-pointer font-medium text-slate-600 dark:text-slate-300">
                  Lihat Penjelasan Umum (I. UMUM) yang terdeteksi
                </summary>
                <p className="mt-2 whitespace-pre-line leading-relaxed text-slate-500 dark:text-slate-400">
                  {generalExplanation}
                </p>
              </details>
            )}

            {ocrError && (
              <p role="alert" className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {ocrError}
              </p>
            )}

            {/* Daftar pasal hasil parse (editable) */}
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold">
                Pratinjau &amp; Sunting Pasal ({items.length})
              </p>
              <Button size="xs" variant="outline" onClick={addManualArticle}>
                <Plus /> Tambah pasal manual
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
                  Tidak ada pola &ldquo;Pasal …&rdquo; yang terdeteksi otomatis.
                  PDF ini mungkin hasil pindaian gambar (OCR) atau gunakan tombol
                  &ldquo;Tambah pasal manual&rdquo;.
                </div>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {items.map((item) => (
                    <li
                      key={item.draftId}
                      id={`parse-item-${item.draftId}`}
                      className={`flex flex-col gap-2 rounded-xl border bg-card p-3 transition-all dark:bg-dark-card ${
                        highlightedDraftId === item.draftId
                          ? "border-amber-400 ring-2 ring-amber-400/60"
                          : "border-slate-200/70 dark:border-slate-800"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={item.article_number}
                          onChange={(event) =>
                            updateItem(item.draftId, {
                              article_number: event.target.value,
                            })
                          }
                          aria-label="Nomor pasal"
                          className="h-8 w-32 rounded-lg border border-input bg-background px-2 text-xs font-semibold outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        />
                        <input
                          value={item.chapter ?? ""}
                          onChange={(event) =>
                            updateItem(item.draftId, {
                              chapter: event.target.value || null,
                            })
                          }
                          placeholder="BAB (opsional)"
                          className="h-8 min-w-[10rem] flex-1 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        />
                        <input
                          value={item.section ?? ""}
                          onChange={(event) =>
                            updateItem(item.draftId, {
                              section: event.target.value || null,
                            })
                          }
                          placeholder="Bagian / Paragraf (opsional)"
                          className="h-8 min-w-[10rem] flex-1 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        />
                        <Button
                          size="icon-xs"
                          variant="destructive"
                          onClick={() => removeItem(item.draftId)}
                          title="Hapus pasal dari hasil parse"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                      <textarea
                        value={item.content}
                        onChange={(event) =>
                          updateItem(item.draftId, { content: event.target.value })
                        }
                        rows={3}
                        placeholder="Isi pasal…"
                        className={`${FIELD_CLASS} resize-y leading-relaxed`}
                      />
                      <textarea
                        value={item.explanation ?? ""}
                        onChange={(event) =>
                          updateItem(item.draftId, {
                            explanation: event.target.value || null,
                          })
                        }
                        rows={2}
                        placeholder="Penjelasan pasal (otomatis tertaut bila tersedia di II. PASAL DEMI PASAL)…"
                        className={`${FIELD_CLASS} resize-y italic`}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {errorText && (
              <p role="alert" className="text-xs font-medium text-rose-500">
                {errorText}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Tutup
          </Button>
          {stage === "preview" && (
            <Button
              onClick={() => void handleSave()}
              disabled={saving || items.length === 0}
            >
              {saving ? "Menyimpan ke SQLite…" : `Simpan ${items.length} pasal`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
