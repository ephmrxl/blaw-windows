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
 * Mengurutkan token teks pdf.js per halaman berdasarkan koordinat Y
 * (descending: baris dari atas ke bawah) lalu koordinat X
 * (ascending: kiri ke kanan) agar nomor urut definisi (seperti `1.` dan `2.`
 * pada Pasal 1) tetap terurut alami dan tidak berpindah ke akhir paragraf.
 * PDF origin (0,0) di kiri atas, sehingga Y yang lebih besar = lebih bawah.
 */
function sortTextItemsPerPage(items: TextItemLike[]): TextItemLike[] {
  return items.sort((a, b) => {
    const yA = a.transform[5] ?? 0;
    const yB = b.transform[5] ?? 0;
    // Urutkan Y descending (nilai lebih besar = lebih bawah = tampil lebih atas di urutan)
    const yDiff = yB - yA;
    if (Math.abs(yDiff) > 1) return yDiff; // toleransi baris kecil
    // Jika Y cukup sama, urutkan X ascending (kiri ke kanan)
    const xA = a.transform[4] ?? 0;
    const xB = b.transform[4] ?? 0;
    return xA - xB;
  });
}

/**
 * Mengelompokkan token teks pdf.js menjadi baris berdasarkan koordinat Y
 * agar struktur BAB / Pasal / Ayat / Huruf / Angka tetap terjaga.
 */
function reconstructPageLines(items: unknown[]): string {
  const sorted = sortTextItemsPerPage(items.filter(isTextItem));
  const lines: string[] = [];
  let currentLine = "";
  let lastY: number | null = null;

  for (const raw of sorted) {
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
