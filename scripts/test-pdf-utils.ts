// Unit test ringan untuk helper manajemen PDF (src/lib/pdf-utils.ts).
// Jalankan: npm run test:pdf

import assert from "node:assert/strict";
import {
  averageCharsPerPage,
  deriveFileNameFromUrl,
  formatBytes,
  isPdfHeader,
  isLikelyScannedPdf,
  sanitizePdfFileName,
  validatePdfUrl,
} from "../src/lib/pdf-utils.ts";

// ---------- sanitizePdfFileName ----------

// Karakter ilegal Windows dibuang.
assert.equal(sanitizePdfFileName('a\\b:c*d?e"f<g>h|i.pdf'), "abcdefghi.pdf");
// Spasi/titik di UJUNG dirapikan (Windows tidak menyukainya); spasi internal
// dan spasi sebelum ekstensi tetap sah.
assert.equal(sanitizePdfFileName("  UU ITE  "), "UU ITE.pdf");
assert.equal(sanitizePdfFileName("UU ITE .pdf  "), "UU ITE .pdf");
assert.equal(sanitizePdfFileName("laporan..."), "laporan.pdf");
// Ekstensi ditambahkan bila belum ada; ekstensi .PDFexisting dipertahankan.
assert.equal(sanitizePdfFileName("berkas"), "berkas.pdf");
assert.equal(sanitizePdfFileName("berkas.PDF"), "berkas.PDF");
// Input kosong / hanya karakter ilegal → fallback.
assert.equal(sanitizePdfFileName(""), "pdf.pdf");
assert.equal(sanitizePdfFileName("///"), "pdf.pdf");
// Karakter kontrol dibuang.
assert.equal(sanitizePdfFileName("u\u0000it\u001F.pdf"), "uit.pdf");
// Nama panjang dipotong dengan aman.
const longName = sanitizePdfFileName(`${"x".repeat(300)}.pdf`);
assert.ok([...longName].length <= 184, `nama panjang harus dipotong (dapat ${[...longName].length})`);
assert.ok(longName.endsWith(".pdf"));

// ---------- validatePdfUrl ----------

assert.equal(validatePdfUrl("").ok, false);
assert.equal(validatePdfUrl("bukan-url").ok, false);
assert.equal(validatePdfUrl("ftp://jdih.example/id.pdf").ok, false);
assert.equal(validatePdfUrl("file:///C:/x.pdf").ok, false);
const okHttp = validatePdfUrl("http://jdih.example/x.pdf");
assert.equal(okHttp.ok, true);
const okHttps = validatePdfUrl(" https://jdih.example/x.pdf?a=1 ");
assert.equal(okHttps.ok, true);
if (okHttps.ok) assert.equal(okHttps.url, "https://jdih.example/x.pdf?a=1");

// ---------- deriveFileNameFromUrl ----------

assert.equal(
  deriveFileNameFromUrl("https://jdih.example/download/UU%20ITE%2011.pdf?token=abc"),
  "UU ITE 11.pdf",
);
assert.equal(deriveFileNameFromUrl("https://jdih.example/"), "pdf.pdf");
assert.equal(deriveFileNameFromUrl("tidak-valid"), "pdf.pdf");
assert.equal(deriveFileNameFromUrl("https://x/a/b/c.pdf"), "c.pdf");

// ---------- formatBytes ----------

assert.equal(formatBytes(0), "0 B");
assert.equal(formatBytes(999), "999 B");
assert.equal(formatBytes(1024), "1,0 KB");
assert.equal(formatBytes(1536), "1,5 KB");
assert.equal(formatBytes(1024 * 1024), "1,0 MB");
assert.equal(formatBytes(12.5 * 1024 * 1024), "12,5 MB");
assert.equal(formatBytes(123 * 1024 * 1024), "123 MB");
assert.equal(formatBytes(2 * 1024 * 1024 * 1024), "2,0 GB");
assert.equal(formatBytes(-5), "—");
assert.equal(formatBytes(Number.NaN), "—");

// ---------- isPdfHeader ----------

const pdfBytes = new TextEncoder().encode("%PDF-1.7 isi dokumen");
assert.equal(isPdfHeader(pdfBytes), true);
assert.equal(isPdfHeader(Array.from(pdfBytes)), true);
assert.equal(isPdfHeader(pdfBytes.buffer), true);
assert.equal(isPdfHeader(new TextEncoder().encode("<html>error 404</html>")), false);
assert.equal(isPdfHeader(new Uint8Array([37, 80, 45])), false); // terlalu pendek

// ---------- deteksi PDF hasil scan (OCR fallback) ----------

assert.equal(isLikelyScannedPdf(["", "   \n  "], 2), true, "PDF tanpa teks = hasil scan");
assert.equal(
  isLikelyScannedPdf(["Pasal 1", "Pasal 2"], 2),
  true,
  "rata-rata < 40 karakter = hasil scan",
);
assert.equal(
  isLikelyScannedPdf([
    "Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik. ".repeat(2),
    "Ketentuan umum pasal 1 sampai pasal 5 diatur dalam batang tubuh undang-undang. ".repeat(2),
  ], 2),
  false,
  "PDF teks normal bukan hasil scan",
);
assert.equal(isLikelyScannedPdf([], 0), false, "PDF tanpa halaman tidak dianggap scan");
assert.equal(averageCharsPerPage(["abc", "abcde"], 2), 4);

console.log("✓ pdf-utils: sanitasi nama file, validasi URL, format byte, header %PDF-, & deteksi PDF scan LOLOS");
