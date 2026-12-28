// OCR PDF hasil scan: pdfjs-dist v6 merender halaman ke canvas, lalu
// tesseract.js (lazy-loaded di modul ini) mengenali teks dengan model bahasa
// Indonesia yang dibaca langsung dari `<storage_root>/tessdata/ind.traineddata`.
// Worker, core WASM, dan model semuanya lokal — tanpa CDN saat OCR dijalankan.
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import tesseractWorkerUrl from "tesseract.js/dist/worker.min.js?url";
import tesseractCoreUrl from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import { readPdfBytes } from "./pdf-storage";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

// Model bahasa `ind.traineddata` disajikan oleh protokol Tauri lokal `blawocr`
// (lihat src-tauri/src/lib.rs) dari `<storage_root>/tessdata/`. Pada Windows
// protokol kustom Tauri diakses sebagai `http://<scheme>.localhost`.
const OCR_LANG_BASE_URL =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)
    ? "http://blawocr.localhost"
    : "blawocr://localhost";

export interface OcrProgressInfo {
  /** Halaman pemrosesan ke-sekian dalam rentang (1..totalPages). */
  currentPage: number;
  totalPages: number;
  /** Nomor halaman asli di dalam PDF. */
  pageNumber: number;
  stage: string;
}

export interface OcrPdfResult {
  pages: string[];
  pageCount: number;
  processedPages: number;
}

export class OcrCancelledError extends Error {
  constructor() {
    super("OCR dibatalkan oleh pengguna.");
    this.name = "OcrCancelledError";
  }
}

const MAX_CANVAS_DIMENSION = 4096;
const OCR_RENDER_SCALE = 2.0;

const STAGE_LABELS: Record<string, string> = {
  "loading tesseract core": "Memuat mesin OCR (WASM)…",
  "initializing tesseract": "Menyiapkan mesin OCR…",
  "initializing api": "Menyiapkan mesin OCR…",
  "loading language traineddata": "Memuat model bahasa Indonesia…",
  "recognizing text": "Mengenali teks halaman…",
};

function formatStage(status: string | undefined): string {
  if (!status) return "Memproses OCR…";
  const lower = status.toLowerCase();
  const mapped = STAGE_LABELS[lower];
  if (mapped) return mapped;
  if (lower.includes("loading")) return "Memuat komponen OCR…";
  if (lower.includes("initializ")) return "Menyiapkan mesin OCR…";
  return "Memproses OCR…";
}

/**
 * Menjalankan OCR offline untuk rentang halaman tertentu pada PDF lokal.
 * @param filePath path absolut PDF di dalam `BlawData/pdfs/`
 * @param options.fromPage / toPage rentang 1-based (inklusif)
 * @param options.onProgress callback progres per halaman
 * @param options.isCancelled fungsi cek pembatalan (dari UI)
 * @param options.onCancelReady dipanggil dengan fungsi untuk membatalkan paksa
 */
export async function ocrPdfPagesFromLocalPdf(
  filePath: string,
  options: {
    fromPage: number;
    toPage: number;
    onProgress?: (progress: OcrProgressInfo) => void;
    isCancelled?: () => boolean;
    onCancelReady?: (cancel: () => void) => void;
  },
): Promise<OcrPdfResult> {
  const { createWorker, OEM } = await import("tesseract.js");
  const bytes = await readPdfBytes(filePath);

  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  let cancelRequested = false;
  let currentIndex = 0;
  let currentPageNumber = options.fromPage;

  const checkCancelled = () => {
    if (cancelRequested || options.isCancelled?.()) {
      throw new OcrCancelledError();
    }
  };

  try {
    const doc = await loadingTask.promise;
    const totalPdfPages = doc.numPages;
    const fromPage = Math.max(1, Math.min(options.fromPage, totalPdfPages));
    const toPage = Math.max(fromPage, Math.min(options.toPage, totalPdfPages));
    const pageNumbers: number[] = [];
    for (let page = fromPage; page <= toPage; page += 1) {
      pageNumbers.push(page);
    }

    options.onProgress?.({
      currentPage: 0,
      totalPages: pageNumbers.length,
      pageNumber: fromPage,
      stage: "Menyiapkan mesin OCR offline…",
    });

    checkCancelled();

    worker = await createWorker("ind", OEM.LSTM_ONLY, {
      // Worker & core dimuat dari asset lokal (Vite ?url), bukan CDN.
      workerPath: tesseractWorkerUrl,
      corePath: tesseractCoreUrl,
      // Model bahasa diambil dari protokol Tauri lokal, bukan CDN.
      langPath: OCR_LANG_BASE_URL,
      workerBlobURL: false,
      cacheMethod: "none",
      gzip: false,
      logger: (message) => {
        if (cancelRequested) return;
        options.onProgress?.({
          currentPage: currentIndex + 1,
          totalPages: pageNumbers.length,
          pageNumber: currentPageNumber,
          stage: formatStage(message.status),
        });
      },
    });

    options.onCancelReady?.(() => {
      cancelRequested = true;
      if (worker) {
        void worker.terminate().catch(() => undefined);
      }
    });

    checkCancelled();

    const pages: string[] = [];
    for (let index = 0; index < pageNumbers.length; index += 1) {
      const pageNumber = pageNumbers[index];
      currentIndex = index;
      currentPageNumber = pageNumber;
      checkCancelled();

      options.onProgress?.({
        currentPage: index + 1,
        totalPages: pageNumbers.length,
        pageNumber,
        stage: `Merender halaman ${pageNumber}…`,
      });

      const page = await doc.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      // Batasi dimensi canvas agar tidak menghabiskan RAM saat skala 2.0.
      const longestSide = Math.max(baseViewport.width, baseViewport.height);
      const safeScale = Math.min(
        OCR_RENDER_SCALE,
        longestSide > 0 ? MAX_CANVAS_DIMENSION / longestSide : OCR_RENDER_SCALE,
      );
      const viewport = page.getViewport({ scale: safeScale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));

      try {
        const renderTask = page.render({ canvas, viewport });
        await renderTask.promise;
        checkCancelled();

        options.onProgress?.({
          currentPage: index + 1,
          totalPages: pageNumbers.length,
          pageNumber,
          stage: `Mengenali teks halaman ${pageNumber}…`,
        });

        let result: Awaited<ReturnType<typeof worker.recognize>>;
        try {
          result = await worker.recognize(canvas);
        } catch (recognizeError) {
          if (cancelRequested || options.isCancelled?.()) {
            throw new OcrCancelledError();
          }
          throw recognizeError;
        }
        if (cancelRequested || options.isCancelled?.()) {
          throw new OcrCancelledError();
        }
        pages.push((result.data?.text ?? "").trim());
      } finally {
        // Lepaskan memori canvas lebih awal.
        canvas.width = 0;
        canvas.height = 0;
      }

      options.onProgress?.({
        currentPage: index + 1,
        totalPages: pageNumbers.length,
        pageNumber,
        stage: `Selesai halaman ${pageNumber} dari ${toPage}…`,
      });
    }

    return {
      pages,
      pageCount: totalPdfPages,
      processedPages: pageNumbers.length,
    };
  } finally {
    if (worker) {
      await worker.terminate().catch(() => undefined);
    }
    await loadingTask.destroy().catch(() => undefined);
  }
}
