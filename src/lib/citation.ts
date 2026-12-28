// Formatter sitasi standar penulisan hukum Indonesia (Footnote & Daftar Pustaka).
// Modul murni tanpa dependensi Tauri agar mudah diuji via scripts/test-citation.ts.
// Referensi: docs/rules/indo-legal-parser.md

export interface CitationRegulation {
  type: string;
  number: string;
  year: number;
  title: string;
  ln_info?: string | null;
  tln_info?: string | null;
}

export interface CitationArticle {
  article_number: string;
  content: string;
}

export interface FormatCitationOptions {
  /** Nomor pasal (mis. "Pasal 27" atau "Pasal 27 ayat (1)"). */
  articleNumber?: string | null;
  /** Ayat opsional jika belum tertulis di articleNumber. */
  ayat?: string | null;
  /** Daftar judul/label peraturan pengubah (mis. dari relasi diubah_oleh). */
  amendedBy?: string[] | null;
}

export type CopyCitationMode =
  | "text-only"
  | "text-and-footnote"
  | "footnote-only"
  | "bibliography";

function cleanPart(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").trim().replace(/[.,;:\s]+$/, "");
}

function buildAmendingClause(amendedBy?: string[] | null): string {
  if (!amendedBy || amendedBy.length === 0) return "";
  const cleaned = amendedBy.map((item) => cleanPart(item)).filter(Boolean);
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) {
    return `sebagaimana telah diubah dengan ${cleaned[0]}`;
  }
  const latest = cleaned[cleaned.length - 1];
  return `sebagaimana telah diubah beberapa kali terakhir dengan ${latest}`;
}

function buildArticleRef(
  articleNumber?: string | null,
  ayat?: string | null,
): string {
  const num = cleanPart(articleNumber);
  if (!num) return "";
  const normalizedNum = /^pasal\s+/i.test(num) ? num : `Pasal ${num}`;
  const cleanAyat = cleanPart(ayat);
  if (!cleanAyat) return normalizedNum;
  if (/ayat\s*\(/i.test(normalizedNum)) return normalizedNum;
  const ayatNum = cleanAyat.replace(/^ayat\s*/i, "").replace(/[()]/g, "").trim();
  return ayatNum ? `${normalizedNum} ayat (${ayatNum})` : normalizedNum;
}

function resolveRegulationTitle(regulation: CitationRegulation): string {
  const title = cleanPart(regulation.title);
  if (title) return title;
  const type = cleanPart(regulation.type) || "Peraturan";
  const number = cleanPart(regulation.number);
  const year = regulation.year ? `Tahun ${regulation.year}` : "";
  return [type, number ? `Nomor ${number}` : "", year].filter(Boolean).join(" ");
}

/** Rapikan tanda baca: cegah koma ganda, spasi sebelum koma/titik, dan kurung kosong. */
function tidyPunctuation(text: string): string {
  return text
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .replace(/\.\s*\.+/g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Format sitasi Footnote standar penulisan hukum Indonesia.
 * Contoh lengkap:
 * "Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik,
 *  sebagaimana telah diubah dengan Undang-Undang Nomor 1 Tahun 2024 tentang ...,
 *  Pasal 27, LN RI Tahun 2008 No. 58, TLN No. 4843."
 * Bagian opsional (ln_info, tln_info, amendedBy, articleNumber) yang kosong
 * dihilangkan tanpa koma ganda atau kurung kosong.
 */
export function formatFootnote(
  regulation: CitationRegulation,
  options: FormatCitationOptions = {},
): string {
  const baseTitle = resolveRegulationTitle(regulation);
  const amending = buildAmendingClause(options.amendedBy);
  const articleRef = buildArticleRef(options.articleNumber, options.ayat);
  const ln = cleanPart(regulation.ln_info);
  const tln = cleanPart(regulation.tln_info);

  const parts = [baseTitle, amending, articleRef, ln, tln].filter(Boolean);
  return tidyPunctuation(`${parts.join(", ")}.`);
}

/**
 * Format sitasi Daftar Pustaka standar penulisan hukum Indonesia.
 * Contoh:
 * "Indonesia. Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik.
 *  Lembaran Negara RI Tahun 2008 No. 58, Tambahan Lembaran Negara No. 4843."
 */
export function formatBibliography(
  regulation: CitationRegulation,
  options: Pick<FormatCitationOptions, "amendedBy"> = {},
): string {
  const baseTitle = resolveRegulationTitle(regulation);
  const amending = buildAmendingClause(options.amendedBy);
  const ln = cleanPart(regulation.ln_info);
  const tln = cleanPart(regulation.tln_info);

  const mainSegment = amending ? `${baseTitle}, ${amending}` : baseTitle;
  const pubSegment = [ln, tln].filter(Boolean).join(", ");

  const full = pubSegment
    ? `Indonesia. ${mainSegment}. ${pubSegment}.`
    : `Indonesia. ${mainSegment}.`;
  return tidyPunctuation(full);
}

/** Membangun teks siap salin untuk tombol 1-klik pada kartu pasal. */
export function buildArticleCopyText(
  mode: CopyCitationMode,
  regulation: CitationRegulation,
  article: CitationArticle,
  options: Pick<FormatCitationOptions, "amendedBy"> = {},
): string {
  const articleHeader = buildArticleRef(article.article_number);
  const content = article.content.trim();
  const plainArticle = articleHeader ? `${articleHeader}\n${content}` : content;

  switch (mode) {
    case "text-only":
      return plainArticle;
    case "footnote-only":
      return formatFootnote(regulation, {
        articleNumber: article.article_number,
        amendedBy: options.amendedBy,
      });
    case "bibliography":
      return formatBibliography(regulation, {
        amendedBy: options.amendedBy,
      });
    case "text-and-footnote": {
      const footnote = formatFootnote(regulation, {
        articleNumber: article.article_number,
        amendedBy: options.amendedBy,
      });
      return `${plainArticle}\n\n—\nFootnote: ${footnote}`;
    }
  }
}

export const COPY_CITATION_OPTIONS: {
  id: CopyCitationMode;
  label: string;
  description: string;
}[] = [
  {
    id: "text-only",
    label: "Teks Pasal saja",
    description: "Nomor pasal beserta isi lengkap",
  },
  {
    id: "text-and-footnote",
    label: "Pasal + Footnote",
    description: "Teks pasal diikuti catatan kaki resmi",
  },
  {
    id: "footnote-only",
    label: "Footnote saja",
    description: "Sitasi catatan kaki untuk makalah/skripsi",
  },
  {
    id: "bibliography",
    label: "Daftar Pustaka",
    description: "Entri bibliografi peraturan perundang-undangan",
  },
];
