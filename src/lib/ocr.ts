// Wrapper command Rust untuk paket bahasa OCR Indonesia (offline-first).
import { invoke } from "@tauri-apps/api/core";

export interface OcrLangStatus {
  exists: boolean;
  path: string;
  size_bytes: number;
  language: string;
}

export async function getOcrLangStatus(): Promise<OcrLangStatus> {
  return invoke<OcrLangStatus>("get_ocr_lang_status");
}

export async function downloadOcrLangPack(): Promise<OcrLangStatus> {
  return invoke<OcrLangStatus>("download_ocr_lang_pack");
}

/** Membaca byte `ind.traineddata` lokal untuk diberikan langsung ke tesseract.js. */
export async function readOcrLangBytes(): Promise<Uint8Array> {
  const result = await invoke<ArrayBuffer | number[]>("read_ocr_lang_file");
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  return new Uint8Array(result);
}
