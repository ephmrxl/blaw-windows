// Helper murni untuk manajemen PDF: sanitasi nama file, validasi URL,
// format ukuran byte, dan validasi magic number %PDF-.
// Dipakai oleh PDF Vault & diuji via scripts/test-pdf-utils.ts.

const WINDOWS_ILLEGAL_CHARS = /[\\/:*?"<>|\u0000-\u001F]/g;
const PDF_MAGIC = "%PDF-";

/**
 * Sanitasi nama file PDF: buang karakter ilegal Windows (\ / : * ? " < > |)
 * dan karakter kontrol, rapikan spasi/titik di ujung, batasi panjang, dan
 * pastikan berakhiran `.pdf`. Cermin dari sanitize_file_name() di Rust
 * (validasi sisi server tetap berlaku sebagai lapis keamanan kedua).
 */
export function sanitizePdfFileName(raw: string): string {
  let cleaned = raw.replace(WINDOWS_ILLEGAL_CHARS, "");
  cleaned = cleaned.trim().replace(/^[.\s]+|[.\s]+$/g, "");
  if (!cleaned) cleaned = "pdf";
  if ([...cleaned].length > 180) {
    cleaned = [...cleaned].slice(0, 180).join("").replace(/[.\s]+$/g, "");
    if (!cleaned) cleaned = "pdf";
  }
  if (!cleaned.toLowerCase().endsWith(".pdf")) cleaned += ".pdf";
  return cleaned;
}

export type PdfUrlValidation =
  | { ok: true; url: string }
  | { ok: false; error: string };

/** Validasi skema URL untuk unduhan PDF: hanya http/https yang diizinkan. */
export function validatePdfUrl(raw: string): PdfUrlValidation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Masukkan URL PDF terlebih dahulu." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "URL tidak valid." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Hanya URL dengan skema http/https yang diizinkan." };
  }
  return { ok: true, url: trimmed };
}

/** Turunkan nama file dari segmen terakhir URL (decodeURIComponent + sanitasi). */
export function deriveFileNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return sanitizePdfFileName("pdf");
    let decoded = last;
    try {
      decoded = decodeURIComponent(last);
    } catch {
      // Biarkan apa adanya bila encoding tidak sah.
    }
    return sanitizePdfFileName(decoded);
  } catch {
    return sanitizePdfFileName("pdf");
  }
}

/** Format ukuran byte dalam Bahasa Indonesia (mis. "12,3 MB"). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted = value >= 100 ? value.toFixed(0) : value.toFixed(1);
  return `${formatted.replace(".", ",")} ${units[unitIndex]}`;
}

/** Cek magic number %PDF- pada byte pertama (lapis frontend; otoritatif di Rust). */
export function isPdfHeader(bytes: Uint8Array | number[] | ArrayBuffer): boolean {
  const view =
    bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : bytes instanceof Uint8Array
        ? bytes
        : new Uint8Array(bytes);
  if (view.length < PDF_MAGIC.length) return false;
  return PDF_MAGIC.split("").every((ch, index) => view[index] === ch.charCodeAt(0));
}

/** Ambang rata-rata karakter per halaman untuk mendeteksi PDF hasil scan. */
export const SCANNED_PDF_AVG_CHARS_THRESHOLD = 40;

/** Rata-rata jumlah karakter teks (tanpa spasi berlebih) per halaman PDF. */
export function averageCharsPerPage(pages: string[], pageCount: number): number {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return 0;
  const totalChars = pages.reduce(
    (sum, page) => sum + page.replace(/\s+/g, " ").trim().length,
    0,
  );
  return totalChars / pageCount;
}

/**
 * PDF dianggap "hasil scan" bila punya halaman tetapi rata-rata teks hasil
 * ekstraksi < 40 karakter per halaman (kemungkinan besar gambar tanpa layer teks).
 */
export function isLikelyScannedPdf(pages: string[], pageCount: number): boolean {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return false;
  return averageCharsPerPage(pages, pageCount) < SCANNED_PDF_AVG_CHARS_THRESHOLD;
}
