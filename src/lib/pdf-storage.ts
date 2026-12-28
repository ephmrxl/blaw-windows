// Wrapper command Rust untuk manajemen file PDF di <storage>/pdfs/.
// Semua operasi file/unduhan berjalan di Rust (di luar UI thread) dengan
// validasi path traversal — lihat src-tauri/src/lib.rs.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./db";

export interface PdfDownloadProgress {
  received_bytes: number;
  total_bytes: number | null;
  file_name: string;
}

export interface DownloadedPdf {
  file_name: string;
  local_pdf_path: string;
  pdf_size_bytes: number;
}

export interface PdfStorageFile {
  file_name: string;
  local_pdf_path: string;
  size_bytes: number;
  modified_unix: number;
}

export interface PdfStorageStats {
  pdfs_dir: string;
  total_bytes: number;
  file_count: number;
  files: PdfStorageFile[];
}

export interface PdfImportResult {
  imported: string[];
  errors: string[];
}

export function isPdfStorageAvailable(): boolean {
  return isTauriRuntime();
}

export async function downloadPdf(
  url: string,
  fileName?: string,
): Promise<DownloadedPdf> {
  return invoke<DownloadedPdf>("download_pdf", { url, fileName });
}

export async function copyPdfFile(
  srcPath: string,
  fileName?: string,
): Promise<DownloadedPdf> {
  return invoke<DownloadedPdf>("copy_pdf_file", { srcPath, fileName });
}

/**
 * Membaca isi PDF menjadi Uint8Array (untuk pdfjs-dist). Command Rust
 * mengembalikan Vec<u8> yang dikirim sebagai payload biner IPC; secara
 * defensif kedua bentuk (ArrayBuffer / array angka) ditangani.
 */
export async function readPdfBytes(path: string): Promise<Uint8Array> {
  const result = await invoke<ArrayBuffer | number[]>("read_pdf_file", {
    path,
  });
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  return new Uint8Array(result);
}

export async function deletePdfFile(path: string): Promise<void> {
  await invoke("delete_pdf_file", { path });
}

export async function getPdfStorageStats(): Promise<PdfStorageStats> {
  return invoke<PdfStorageStats>("get_pdf_storage_stats");
}

export async function getPdfStorageDir(): Promise<string> {
  return invoke<string>("get_pdf_storage_dir");
}

/** Mendengarkan event progres unduhan dari Rust (emisi ~8x/detik). */
export function onDownloadProgress(
  handler: (progress: PdfDownloadProgress) => void,
): Promise<UnlistenFn> {
  return listen<PdfDownloadProgress>("pdf-download-progress", (event) =>
    handler(event.payload),
  );
}

/** Impor beberapa path file (drag-and-drop / picker): salin yang .pdf saja. */
export async function importPdfPaths(paths: string[]): Promise<PdfImportResult> {
  const imported: string[] = [];
  const errors: string[] = [];
  const pdfPaths = paths.filter((path) => path.toLowerCase().endsWith(".pdf"));
  for (const path of pdfPaths) {
    const name = path.split(/[\\/]/).pop() ?? path;
    try {
      const result = await copyPdfFile(path);
      imported.push(result.file_name);
    } catch (error) {
      errors.push(`${name}: ${String(error)}`);
    }
  }
  const skipped = paths.length - pdfPaths.length;
  if (skipped > 0) {
    errors.push(`${skipped} file selain PDF dilewati.`);
  }
  return { imported, errors };
}
