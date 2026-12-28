// Wrapper command Rust untuk pencarian & fetch detail peraturan online.
// Semua request HTTP dijalankan di backend Rust (reqwest) — bebas CORS dan
// CSP ketat aplikasi tetap utuh. Lihat src-tauri/src/online/.
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./db";

export interface OnlineSearchQuery {
  provider: string;
  keywords: string;
  jenis?: string | null;
  tahun?: string | null;
  nomor?: string | null;
}

export interface OnlineSearchItem {
  source_provider: string;
  source_url: string;
  title: string;
  about: string | null;
  reg_type: string;
  number: string;
  year: number | null;
  status_snippet: string | null;
  pdf_url: string | null;
}

export interface OnlineRelation {
  relation_type: string;
  label: string;
  title: string;
  source_url: string | null;
  reg_type: string | null;
  number: string | null;
  year: number | null;
}

export interface OnlineRegulationDetail {
  source_provider: string;
  source_url: string;
  title: string;
  about: string | null;
  reg_type: string;
  number: string;
  year: number | null;
  enacted_date: string | null;
  ln_info: string | null;
  tln_info: string | null;
  status: string;
  raw_status: string | null;
  pdf_url: string | null;
  relations: OnlineRelation[];
  has_judicial_review: boolean;
}

export interface OnlineError {
  code: string;
  message: string;
  fallback_url: string | null;
}

export const ONLINE_PROVIDERS: {
  id: string;
  label: string;
  domain: string;
}[] = [
  {
    id: "bpk",
    label: "JDIH BPK",
    domain: "peraturan.bpk.go.id",
  },
  {
    id: "peraturan_goid",
    label: "JDIH Kemenkumham",
    domain: "peraturan.go.id",
  },
  {
    id: "pasal_id",
    label: "Pasal.id",
    domain: "pasal.id",
  },
];

export const ONLINE_JENIS_OPTIONS: {
  id: string;
  label: string;
}[] = [
  { id: "semua", label: "Semua jenis" },
  { id: "uud", label: "UUD NRI 1945" },
  { id: "tap-mpr", label: "TAP MPR" },
  { id: "uu", label: "Undang-Undang (UU)" },
  { id: "perppu", label: "Perppu" },
  { id: "pp", label: "Peraturan Pemerintah (PP)" },
  { id: "perpres", label: "Peraturan Presiden (Perpres)" },
  { id: "permen", label: "Peraturan Menteri" },
  { id: "perda", label: "Peraturan Daerah" },
];

export function isOnlineAvailable(): boolean {
  return isTauriRuntime();
}

export async function searchRegulationsOnline(
  query: OnlineSearchQuery,
): Promise<OnlineSearchItem[]> {
  return invoke<OnlineSearchItem[]>("search_regulations_online", { query });
}

export async function fetchRegulationDetailOnline(
  provider: string,
  url: string,
): Promise<OnlineRegulationDetail> {
  return invoke<OnlineRegulationDetail>("fetch_regulation_detail_online", {
    provider,
    url,
  });
}

/**
 * Normalisasi error dari Rust menjadi pesan Bahasa Indonesia yang aman
 * ditampilkan (offline, timeout, diblokir, format berubah, dsb.).
 */
export function describeOnlineError(error: unknown): {
  message: string;
  fallbackUrl: string | null;
  code: string;
} {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "message" in error
  ) {
    const parsed = error as OnlineError;
    return {
      message: parsed.message || "Terjadi kesalahan saat menghubungi portal JDIH.",
      fallbackUrl: parsed.fallback_url ?? null,
      code: String(parsed.code || "network"),
    };
  }
  return {
    message: String(error),
    fallbackUrl: null,
    code: "network",
  };
}
