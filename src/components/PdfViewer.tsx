import { useCallback, useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy, PageViewport, RenderTask } from "pdfjs-dist";
import pdfjsWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { readPdfBytes } from "../lib/pdf-storage";

// Worker 100% offline/lokal via asset Vite (?url) — tanpa CDN, aman di
// WebView2 Windows maupun lingkungan tanpa internet.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

interface PdfViewerProps {
  filePath: string;
  title?: string;
  onClose?: () => void;
  className?: string;
}

interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;

function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** Kotak sorot untuk tiap potongan teks yang memuat kueri pencarian. */
function computeHighlights(
  items: unknown[],
  viewport: PageViewport,
  query: string,
): HighlightBox[] {
  if (!query) return [];
  const lowerQuery = query.toLowerCase();
  const boxes: HighlightBox[] = [];
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null || !("str" in raw)) continue;
    const item = raw as { str: unknown; transform: number[]; width: number };
    if (typeof item.str !== "string") continue;
    if (!item.str.toLowerCase().includes(lowerQuery)) continue;
    const tx = item.transform;
    const [leftX, baselineY] = viewport.convertToViewportPoint(tx[4], tx[5]);
    const [rightX] = viewport.convertToViewportPoint(tx[4] + item.width, tx[5]);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    const [, topY] = viewport.convertToViewportPoint(tx[4], tx[5] + fontHeight);
    boxes.push({
      left: Math.min(leftX, rightX),
      top: Math.min(baselineY, topY),
      width: Math.abs(rightX - leftX),
      height: Math.abs(baselineY - topY),
    });
  }
  return boxes;
}

export default function PdfViewer({
  filePath,
  title,
  onClose,
  className,
}: PdfViewerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [scale, setScale] = useState(1.2);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatches, setSearchMatches] = useState<number[]>([]);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [highlights, setHighlights] = useState<HighlightBox[]>([]);
  const [fullscreen, setFullscreen] = useState(false);

  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const loadTaskRef = useRef<ReturnType<typeof pdfjsLib.getDocument> | null>(
    null,
  );
  const renderTaskRef = useRef<RenderTask | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const pageAreaRef = useRef<HTMLDivElement>(null);
  const baseViewportWidthRef = useRef(0);
  const lastRenderRef = useRef<{ items: unknown[]; viewport: PageViewport } | null>(
    null,
  );
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;

  // Muat dokumen PDF dari byte lokal (command Rust read_pdf_file).
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNumPages(0);
    setPageNumber(1);
    setPageInput("1");
    setSearchMatches([]);
    setActiveMatchIndex(0);
    setHighlights([]);
    lastRenderRef.current = null;

    (async () => {
      try {
        const bytes = await readPdfBytes(filePath);
        const task = pdfjsLib.getDocument({ data: bytes });
        loadTaskRef.current = task;
        const doc = await task.promise;
        if (cancelled) {
          void task.destroy().catch(() => undefined);
          return;
        }
        pdfRef.current = doc;
        setNumPages(doc.numPages);
        setLoading(false);
      } catch (loadError) {
        if (!cancelled) {
          setError(`Gagal membuka PDF: ${String(loadError)}`);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      // pdfjs v6: destroy() tersedia di loading task (juga mematikan worker).
      void loadTaskRef.current?.destroy().catch(() => undefined);
      loadTaskRef.current = null;
      pdfRef.current = null;
    };
  }, [filePath]);

  // Render halaman aktif + text layer + sorotan pencarian.
  useEffect(() => {
    const doc = pdfRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || numPages === 0) return;
    let cancelled = false;

    (async () => {
      try {
        renderTaskRef.current?.cancel();
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;

        const dpr = window.devicePixelRatio || 1;
        const effectiveScale = clampScale(scale);
        const renderViewport = page.getViewport({
          scale: effectiveScale * dpr,
        });
        const textViewport = page.getViewport({ scale: effectiveScale });
        baseViewportWidthRef.current = page.getViewport({ scale: 1 }).width;

        canvas.width = Math.floor(renderViewport.width);
        canvas.height = Math.floor(renderViewport.height);
        canvas.style.width = `${Math.floor(renderViewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(renderViewport.height / dpr)}px`;

        // pdfjs v6: parameter `canvas` menggantikan `canvasContext`.
        const renderTask = page.render({
          canvas,
          viewport: renderViewport,
        });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        if (cancelled) return;

        const container = textLayerRef.current;
        if (container) {
          container.replaceChildren();
          const textContent = await page.getTextContent();
          if (cancelled) return;
          const items = textContent.items as unknown[];
          lastRenderRef.current = { items, viewport: textViewport };
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container,
            viewport: textViewport,
          });
          await textLayer.render();
          if (!cancelled) {
            setHighlights(
              computeHighlights(items, textViewport, searchQueryRef.current.trim()),
            );
          }
        }
      } catch (renderError) {
        // Pembatalan render saat berganti halaman dengan cepat adalah hal normal.
        const name = (renderError as { name?: string } | null)?.name;
        if (!cancelled && name !== "RenderingCancelledException") {
          setError(`Gagal merender halaman: ${String(renderError)}`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pageNumber, scale, numPages, fullscreen]);

  // Sorotan pencarian dihitung ulang tanpa merender ulang canvas.
  useEffect(() => {
    const rendered = lastRenderRef.current;
    if (!rendered) {
      setHighlights([]);
      return;
    }
    setHighlights(
      computeHighlights(rendered.items, rendered.viewport, searchQuery.trim()),
    );
  }, [searchQuery]);

  const runSearch = useCallback(async () => {
    const doc = pdfRef.current;
    const query = searchQuery.trim().toLowerCase();
    if (!doc || !query) {
      setSearchMatches([]);
      setActiveMatchIndex(0);
      return;
    }
    setSearching(true);
    try {
      const matches: number[] = [];
      for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
        const page = await doc.getPage(pageNo);
        const textContent = await page.getTextContent();
        for (const item of textContent.items as unknown[]) {
          if (typeof item !== "object" || item === null || !("str" in item)) {
            continue;
          }
          const str = (item as { str: unknown }).str;
          if (typeof str === "string" && str.toLowerCase().includes(query)) {
            matches.push(pageNo);
          }
        }
      }
      setSearchMatches(matches);
      setActiveMatchIndex(0);
      if (matches.length > 0) setPageNumber(matches[0]);
    } finally {
      setSearching(false);
    }
  }, [searchQuery]);

  const goToMatch = (direction: 1 | -1) => {
    if (searchMatches.length === 0) return;
    const next =
      (activeMatchIndex + direction + searchMatches.length) % searchMatches.length;
    setActiveMatchIndex(next);
    setPageNumber(searchMatches[next]);
  };

  const fitToWidth = () => {
    const container = pageAreaRef.current;
    const baseWidth = baseViewportWidthRef.current;
    if (!container || baseWidth === 0) return;
    const available = container.clientWidth - 32;
    setScale(clampScale(available / baseWidth));
  };

  const commitPageInput = () => {
    const parsed = Number.parseInt(pageInput, 10);
    const target = Number.isFinite(parsed)
      ? Math.min(numPages, Math.max(1, parsed))
      : pageNumber;
    setPageNumber(target);
    setPageInput(String(target));
  };

  const shellClass = fullscreen
    ? "fixed inset-0 z-[70] flex flex-col bg-surface p-3 dark:bg-dark-surface"
    : `relative flex min-h-0 flex-col ${className ?? ""}`;

  return (
    <div className={shellClass}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200/70 px-2 py-1.5 dark:border-slate-800">
        {title && (
          <span className="mr-1 max-w-40 truncate text-xs font-medium text-slate-500 dark:text-slate-400">
            {title}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          title="Halaman sebelumnya"
          aria-label="Halaman sebelumnya"
          disabled={pageNumber <= 1}
          onClick={() => setPageNumber((page) => Math.max(1, page - 1))}
        >
          <ChevronLeft />
        </Button>
        <input
          value={pageInput}
          onChange={(event) => setPageInput(event.target.value)}
          onBlur={commitPageInput}
          onKeyDown={(event) => {
            if (event.key === "Enter") commitPageInput();
          }}
          inputMode="numeric"
          aria-label="Nomor halaman"
          className="h-7 w-12 rounded-md border border-input bg-background text-center text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <span className="text-xs text-slate-500">/ {numPages || "–"}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Halaman berikutnya"
          aria-label="Halaman berikutnya"
          disabled={pageNumber >= numPages}
          onClick={() => setPageNumber((page) => Math.min(numPages, page + 1))}
        >
          <ChevronRight />
        </Button>

        <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

        <Button
          variant="ghost"
          size="icon-sm"
          title="Perkecil"
          aria-label="Perkecil"
          onClick={() => setScale((value) => clampScale(value - 0.1))}
        >
          <ZoomOut />
        </Button>
        <span className="w-10 text-center text-xs tabular-nums text-slate-500">
          {Math.round(scale * 100)}%
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Perbesar"
          aria-label="Perbesar"
          onClick={() => setScale((value) => clampScale(value + 0.1))}
        >
          <ZoomIn />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          title="Sesuaikan dengan lebar"
          onClick={fitToWidth}
        >
          Lebar
        </Button>

        <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

        <div className="flex items-center gap-1">
          <div className="relative">
            <Search className="absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
              placeholder="Cari di PDF…"
              aria-label="Cari teks di dalam PDF"
              className="h-7 w-36 rounded-md border border-input bg-background pr-2 pl-7 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void runSearch()}
            disabled={searching}
          >
            {searching ? "Mencari…" : "Cari"}
          </Button>
          {searchMatches.length > 0 && (
            <>
              <span className="text-xs tabular-nums text-slate-500">
                {activeMatchIndex + 1}/{searchMatches.length}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Hasil sebelumnya"
                aria-label="Hasil pencarian sebelumnya"
                onClick={() => goToMatch(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Hasil berikutnya"
                aria-label="Hasil pencarian berikutnya"
                onClick={() => goToMatch(1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
          {searchQuery.trim() && searchMatches.length === 0 && !searching && (
            <span className="text-xs text-slate-400">Tidak ada hasil</span>
          )}
        </div>

        <span className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            title={fullscreen ? "Keluar layar penuh" : "Buka layar penuh"}
            aria-label={fullscreen ? "Keluar layar penuh" : "Buka layar penuh"}
            onClick={() => setFullscreen((value) => !value)}
          >
            {fullscreen ? <Minimize /> : <Maximize />}
          </Button>
          {onClose && (
            <Button
              variant="ghost"
              size="icon-sm"
              title="Tutup viewer"
              aria-label="Tutup viewer"
              onClick={onClose}
            >
              <X />
            </Button>
          )}
        </span>
      </div>

      {/* Area halaman */}
      {loading && (
        <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
          Memuat PDF…
        </div>
      )}
      {error && !loading && (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-rose-500">
          {error}
        </div>
      )}
      {!loading && !error && (
        <div ref={pageAreaRef} className="min-h-0 flex-1 overflow-auto p-4">
          <div className="relative mx-auto w-fit ring-1 ring-slate-200 dark:ring-slate-700">
            <canvas ref={canvasRef} className="block bg-white" />
            {highlights.map((box, index) => (
              <span
                key={index}
                aria-hidden="true"
                className="pointer-events-none absolute rounded-sm bg-amber-300/40 dark:bg-amber-400/30"
                style={{
                  left: `${box.left}px`,
                  top: `${box.top}px`,
                  width: `${box.width}px`,
                  height: `${box.height}px`,
                }}
              />
            ))}
            <div ref={textLayerRef} className="blaw-pdf-text-layer" />
          </div>
        </div>
      )}
    </div>
  );
}
