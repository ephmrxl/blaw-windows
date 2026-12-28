// Ekstraksi teks per halaman dari PDF lokal di BlawData/pdfs/ menggunakan
// command Rust `read_pdf_file` + `pdfjs-dist` v6 dengan worker lokal offline (?url).
// Diimpor secara dinamis / malas agar bundle utama tetap ringan.
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { readPdfBytes } from "./pdf-storage";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

export interface ExtractedPdfPages {
  pages: string[];
  pageCount: number;
}

interface TextItemLike {
  str: string;
  transform: number[];
  hasEOL?: boolean;
}

function isTextItem(raw: unknown): raw is TextItemLike {
  return (
    typeof raw === "object" &&
    raw !== null &&
    "str" in raw &&
    "transform" in raw &&
    Array.isArray((raw as TextItemLike).transform)
  );
}

/**
 * Mengelompokkan token teks pdf.js menjadi baris berdasarkan koordinat Y
 * agar struktur BAB / Pasal / Ayat / Huruf / Angka tetap terjaga.
 */
function reconstructPageLines(items: unknown[]): string {
  const lines: string[] = [];
  let currentLine = "";
  let lastY: number | null = null;

  for (const raw of items) {
    if (!isTextItem(raw)) continue;
    const text = raw.str;
    const y = raw.transform[5] ?? 0;

    if (lastY !== null && Math.abs(y - lastY) > 3) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = text;
    } else if (!currentLine) {
      currentLine = text;
    } else if (text === "") {
      // Abaikan string kosong (penanda spasi di beberapa PDF).
    } else if (currentLine.endsWith(" ") || text.startsWith(" ")) {
      currentLine += text;
    } else {
      currentLine += ` ${text}`;
    }

    lastY = y;
    if (raw.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = "";
      lastY = null;
    }
  }

  if (currentLine.trim()) lines.push(currentLine.trim());
  return lines.join("\n");
}

export async function extractTextPagesFromLocalPdf(
  filePath: string,
  onProgress?: (currentPage: number, totalPages: number) => void,
): Promise<ExtractedPdfPages> {
  const bytes = await readPdfBytes(filePath);
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  try {
    const doc = await loadingTask.promise;
    const pages: string[] = [];
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      pages.push(reconstructPageLines(content.items));
      onProgress?.(pageNum, doc.numPages);
    }
    return { pages, pageCount: doc.numPages };
  } finally {
    // pdfjs v6: destroy() ada di loading task (juga menghentikan worker).
    await loadingTask.destroy().catch(() => undefined);
  }
}
