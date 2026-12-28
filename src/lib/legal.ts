// Helper hierarki peraturan Indonesia, label relasi, dan pengurutan.
// Referensi: docs/rules/indo-legal-parser.md
import type { Regulation } from "./db";

export interface HierarchyLevel {
  id: string;
  label: string;
  rank: number;
  types: string[];
}

// Urutan hierarki peraturan perundang-undangan Indonesia (UU No. 12/2011
// sebagaimana telah diubah): UUD 1945 → TAP MPR → UU/Perppu → PP → Perpres
// → Permen/Lembaga → Perda, ditambah Putusan MK sebagai jejak pengujian
// materiil (constitutional review impact).
export const HIERARCHY_LEVELS: HierarchyLevel[] = [
  {
    id: "uud",
    label: "UUD NRI 1945",
    rank: 1,
    types: ["UUD", "UUD NRI 1945", "UUD 1945", "DASAR"],
  },
  {
    id: "tap-mpr",
    label: "TAP MPR",
    rank: 2,
    types: ["TAP MPR", "TAPMPR", "KETETAPAN MPR"],
  },
  {
    id: "uu",
    label: "UU/Perppu",
    rank: 3,
    types: ["UU", "UNDANG-UNDANG", "PERPPU"],
  },
  {
    id: "pp",
    label: "PP",
    rank: 4,
    types: ["PP", "PERATURAN PEMERINTAH"],
  },
  {
    id: "perpres",
    label: "Perpres",
    rank: 5,
    types: ["PERPRES", "PERATURAN PRESIDEN"],
  },
  {
    id: "permen",
    label: "Permen/Lembaga",
    rank: 6,
    types: [
      "PERMEN",
      "PERATURAN MENTERI",
      "PERKA",
      "PERLEM",
      "PERATURAN LEMBAGA",
      "PERATURAN DEWAN",
    ],
  },
  {
    id: "perda",
    label: "Perda",
    rank: 7,
    types: ["PERDA", "PERATURAN DAERAH", "PERDAGUK"],
  },
  {
    id: "putusan-mk",
    label: "Putusan MK",
    rank: 8,
    types: ["PUTUSAN MK", "PMK", "PUTUSAN MAHKAMAH KONSTITUSI"],
  },
];

export const HIERARCHY_FILTER_OPTIONS: { id: string; label: string }[] = [
  { id: "semua", label: "Semua tingkat" },
  ...HIERARCHY_LEVELS.map((level) => ({ id: level.id, label: level.label })),
];

export const STATUS_FILTER_OPTIONS: { id: string; label: string }[] = [
  { id: "semua", label: "Semua status" },
  { id: "Berlaku", label: "Berlaku" },
  { id: "Diubah Sebagian", label: "Diubah Sebagian" },
  { id: "Dicabut", label: "Dicabut" },
  { id: "Terdampak Putusan MK", label: "Terdampak Putusan MK" },
];

export function hierarchyIdOf(
  regulation: Pick<Regulation, "type">,
): string | null {
  const normalized = regulation.type.trim().toUpperCase();
  for (const level of HIERARCHY_LEVELS) {
    if (level.types.includes(normalized)) return level.id;
  }
  return null;
}

function hierarchyRankOf(id: string | null): number {
  if (!id) return Number.MAX_SAFE_INTEGER;
  return HIERARCHY_LEVELS.find((level) => level.id === id)?.rank ?? Number.MAX_SAFE_INTEGER;
}

export type SortMode = "hierarki" | "terbaru" | "nomor";

export const SORT_OPTIONS: { id: SortMode; label: string }[] = [
  { id: "hierarki", label: "Hierarki" },
  { id: "terbaru", label: "Terbaru" },
  { id: "nomor", label: "Nomor/Judul" },
];

export function sortRegulations(
  regulations: Regulation[],
  mode: SortMode,
): Regulation[] {
  const sorted = [...regulations];
  sorted.sort((a, b) => {
    if (mode === "terbaru") return b.year - a.year || a.id - b.id;
    if (mode === "nomor") return a.title.localeCompare(b.title, "id");
    return (
      hierarchyRankOf(hierarchyIdOf(a)) - hierarchyRankOf(hierarchyIdOf(b)) ||
      b.year - a.year ||
      a.id - b.id
    );
  });
  return sorted;
}

// ---------- Label relasi peraturan ----------

export const RELATION_LABELS: Record<string, string> = {
  diubah_oleh: "Diubah oleh",
  mengubah_sebagian: "Mengubah sebagian",
  dicabut_oleh: "Dicabut oleh",
  mencabut: "Mencabut",
  melaksanakan: "Melaksanakan",
  diuji_mk: "Diuji MK",
};

export function relationLabel(relationType: string): string {
  return RELATION_LABELS[relationType] ?? relationType.replace(/_/g, " ");
}

// ---------- Label jenis perubahan (Diff Viewer) ----------

export const CHANGE_TYPE_LABELS: Record<string, string> = {
  diubah: "Diubah",
  dihapus: "Dihapus",
  disisipkan: "Disisipkan",
  putusan_mk: "Putusan MK",
};

export const CHANGE_TYPE_OPTIONS: { id: string; label: string }[] = [
  { id: "diubah", label: "Diubah" },
  { id: "dihapus", label: "Dihapus" },
  { id: "disisipkan", label: "Disisipkan" },
  { id: "putusan_mk", label: "Putusan MK" },
];

// ---------- Warna highlight multi-warna (anotasi) ----------

export type HighlightColorId = "yellow" | "blue" | "green" | "pink";

export interface HighlightColorOption {
  id: HighlightColorId;
  label: string;
  swatchClass: string;
  cardTintClass: string;
  badgeClass: string;
}

export const HIGHLIGHT_COLORS: HighlightColorOption[] = [
  {
    id: "yellow",
    label: "Kuning",
    swatchClass: "bg-amber-400",
    cardTintClass: "border-l-amber-400 bg-amber-50/70 dark:bg-amber-500/10",
    badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  {
    id: "blue",
    label: "Biru",
    swatchClass: "bg-sky-400",
    cardTintClass: "border-l-sky-400 bg-sky-50/70 dark:bg-sky-500/10",
    badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  {
    id: "green",
    label: "Hijau",
    swatchClass: "bg-emerald-400",
    cardTintClass: "border-l-emerald-400 bg-emerald-50/70 dark:bg-emerald-500/10",
    badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  {
    id: "pink",
    label: "Merah Muda",
    swatchClass: "bg-rose-400",
    cardTintClass: "border-l-rose-400 bg-rose-50/70 dark:bg-rose-500/10",
    badgeClass: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  },
];

export function getHighlightColor(color: string | null | undefined): HighlightColorOption {
  return (
    HIGHLIGHT_COLORS.find((item) => item.id === color) ?? HIGHLIGHT_COLORS[0]
  );
}

export const FOLDER_COLOR_PRESETS = [
  { label: "Biru Blaw", hex: "#2563EB" },
  { label: "Biru Langit", hex: "#0EA5E9" },
  { label: "Hijau Zamrud", hex: "#10B981" },
  { label: "Amber", hex: "#F59E0B" },
  { label: "Ungu", hex: "#8B5CF6" },
  { label: "Merah Mawar", hex: "#F43F5E" },
];
