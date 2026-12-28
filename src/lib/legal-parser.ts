// Parser murni peraturan perundang-undangan Indonesia (tanpa dependensi DOM/pdfjs/Tauri).
// Dapat langsung diuji via `node scripts/test-parser.ts`.
// Referensi: docs/rules/indo-legal-parser.md

export interface ParsedArticle {
  /** Nomor/label tampilan, mis. "Pasal 27" atau "Pasal 27A". */
  article_number: string;
  /** Kunci normalisasi tanpa spasi & huruf besar, mis. "27A". */
  article_key: string;
  /** Label BAB terakhir sebelum pasal ini (mis. "BAB VII — PERBUATAN YANG DILARANG"). */
  chapter: string | null;
  /** Gabungan Bagian / Paragraf terakhir sebelum pasal ini. */
  section: string | null;
  /** Teks batang tubuh pasal (Ayat, Huruf, Angka dirapikan dengan baris baru). */
  content: string;
  /** Teks penjelasan dari II. PASAL DEMI PASAL yang ditautkan ke pasal ini. */
  explanation: string | null;
  /** Jumlah ayat yang terdeteksi di dalam pasal. */
  ayatCount: number;
}

export interface LegalParseResult {
  articles: ParsedArticle[];
  generalExplanation: string | null;
  removedHeadersFooters: string[];
  chapterCount: number;
  linkedExplanationCount: number;
  /** Kunci pasal yang muncul di bagian II. PASAL DEMI PASAL (termasuk yang yatim). */
  explanationKeys: string[];
}

const PAGE_NUMBER_PATTERNS: RegExp[] = [
  /^[-–—]\s*\d+\s*[-–—]$/,
  /^\d+$/,
  /^halaman\s+\d+(\s*(dari|\/)\s*\d+)?$/i,
  /^hal\.?\s*\d+$/i,
  /^page\s+\d+(\s*of\s*\d+)?$/i,
];

// Pola header/footer dan catchword Lembaran Negara yang rusak OCR (fuzzy matching).
// Memungkinkan variasi seperti REPUBUK, REFUBUK, INDONESI,A, dll.
const LEMBARAN_NEGARA_HEADER_PATTERNS: RegExp[] = [
  // Header standar: PRESIDEN REPUBLIK INDONESIA
  /^PRESIDEN\s+REPUBLIK\s+INDONESIA/,
  // Variasi OCR rusak: REPUBUK, REFUBUK, REFUBUUK, dll.
  /^REPUB[UL]{1,2}K/,
  /^REFUB[UL]{1,2}K/,
  // INDONE$I,A atau INDONESI,A (dengan simbol dolar atau koma)
  /^INDE[SN]ESI,?\s*A?$/i,
  /^INOONESI,?\s*A?$/i,
  // Nomor halaman stood: - 3 -, -3, 3 (sendirian di baris)
  /^[-–—]?\s*\d+\s*[-–—]?$/,
  /^\d+$/,
];

// Pola catchword di awal/akhir halaman yang menempel dengan header:
// Format: nomor_titik spasi teks . . . (diperkirakan catchword yang "terkait" header)
const CATCHWORD_PATTERNS: RegExp[] = [
  // Awal: "3. Peke... . . ." atau "19. Hubungan . . ."
  /^\d+\.\s+[A-Z][a-zA-Z]{2,}\s+\.{3}\s*$/,
  // Akhir: "35. 1(satu) ..." yang menempel header
  /^\d+\.\s+\(\d+\w+\)\s+\.{2,}\s*$/,
  // Catchword dengan spasi berulang di akhir: " ... hukum . . ."
  /\s+\.{2,}\s*$/,
];

/**
 * Cek apakah baris cocok dengan pola header/footer Lembaran Negara (fuzzy).
 */
function isLembaranNegaraHeader(line: string): boolean {
  return LEMBARAN_NEGARA_HEADER_PATTERNS.some((pattern) => pattern.test(line));
}

/**
 * Cek apakah baris cocok dengan pola catchword di awal/akhir halaman.
 */
function isCatchwordLine(line: string): boolean {
  return CATCHWORD_PATTERNS.some((pattern) => pattern.test(line));
}

const BAB_REGEX = /^BAB\s+([IVXLCDM]+|\d+)\b(?:\s*[-–—:.]?\s*(.*))?$/i;
const BAGIAN_REGEX = /^Bagian\s+(Ke[a-z]+|\d+)\b(?:\s*[-–—:.]?\s*(.*))?$/i;
const PARAGRAF_REGEX = /^Paragraf\s+(\d+|[A-Za-z]+)\b(?:\s*[-–—:.]?\s*(.*))?$/i;
const PASAL_REGEX = /^Pasal\s+(\d+[A-Za-z]?)\s*$/i;
const PASAL_INLINE_REGEX = /^Pasal\s+(\d+[A-Za-z]?)\s+(.+)$/i;
const AYAT_REGEX = /^\((\d+[a-z]?)\)\s*(.*)$/;
const HURUF_REGEX = /^([a-z])\.\s+(.*)$/;
const ANGKA_REGEX = /^(\d+)\.\s+(.*)$/;

function normalizeLine(line: string): string {
  return line.replace(/\u00A0/g, " ").replace(/[ \t]+/g, " ").trim();
}

function normalizeHeaderKey(line: string): string {
  return normalizeLine(line).toLowerCase().replace(/\d+/g, "#");
}

export function normalizeArticleKey(raw: string): string {
  return raw
    .replace(/^pasal\s+/i, "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

function isPageNumberLine(line: string): boolean {
  return PAGE_NUMBER_PATTERNS.some((pattern) => pattern.test(line));
}

function isKnownRunningHeader(line: string): boolean {
  return KNOWN_RUNNING_HEADER_PATTERNS.some((pattern) => pattern.test(line));
}

/**
 * Membersihkan nomor halaman serta header/footer yang berulang antarhalaman
 * (2 baris teratas & 2 baris terbawah per halaman).
 */
export function stripRepeatingHeadersAndFooters(pages: string[]): {
  cleanedText: string;
  removedLines: string[];
} {
  const pageLines = pages.map((page) =>
    page
      .split(/\r?\n/)
      .map(normalizeLine)
      .filter((line) => line.length > 0),
  );

  // Hitung frekuensi kandidat header/footer di tepi atas & bawah halaman.
  const edgeFrequency = new Map<string, { count: number; sample: string }>();
  if (pageLines.length >= 2) {
    for (const lines of pageLines) {
      const seenInPage = new Set<string>();
      const edges = [...lines.slice(0, 2), ...lines.slice(-2)];
      for (const edge of edges) {
        if (edge.length > 120) continue;
        // Jangan pernah menghapus baris struktur hukum.
        if (
          BAB_REGEX.test(edge) ||
          PASAL_REGEX.test(edge) ||
          BAGIAN_REGEX.test(edge) ||
          PARAGRAF_REGEX.test(edge)
        ) {
          continue;
        }
        const key = normalizeHeaderKey(edge);
        if (seenInPage.has(key)) continue;
        seenInPage.add(key);
        const existing = edgeFrequency.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          edgeFrequency.set(key, { count: 1, sample: edge });
        }
      }
    }
  }

  const threshold = pageLines.length >= 3 ? Math.max(2, Math.ceil(pageLines.length * 0.4)) : 2;
  const repeatingKeys = new Set<string>();
  const removedSamples = new Set<string>();

  for (const [key, info] of edgeFrequency.entries()) {
    if (info.count >= threshold) {
      repeatingKeys.add(key);
      removedSamples.add(info.sample);
    }
  }

  // Bersihkan baris yang terdeteksi sebagai header/footer Lembaran Negara
  // atau catchword yang menempel dengannya (fuzzy matching OCR rusak).
  // Lakukan setelah perhitungan frekuensi agar baris dengan frekuensi tinggi
  // tetap ikut dibuang, tetapi jangan membuang baris struktur hukum.
  const cleanedPageLines: string[][] = [];
  for (const lines of pageLines) {
    const kept: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const key = normalizeHeaderKey(line);

      // Lewati baris yang sesuai pola header/footer Lembaran Negara (fuzzy).
      if (isLembaranNegaraHeader(line)) {
        removedSamples.add(line);
        continue;
      }
      // Lewati baris catchword yang menempel dengan header halaman.
      if (isCatchwordLine(line)) {
        removedSamples.add(line);
        continue;
      }
      // Jangan pernah menghapus baris struktur hukum (BAB, Pasal, dll).
      if (
        BAB_REGEX.test(line) ||
        PASAL_REGEX.test(line) ||
        BAGIAN_REGEX.test(line) ||
        PARAGRAF_REGEX.test(line)
      ) {
        kept.push(line);
        continue;
      }
      if (atEdge && repeatingKeys.has(key)) {
        continue;
      }
      kept.push(line);
    }
    cleanedPageLines.push(kept);
  }

  const cleanedPages: string[] = [];
  for (const lines of pageLines) {
    const kept: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const atEdge = i < 3 || i >= lines.length - 3;
      const key = normalizeHeaderKey(line);

      if (isPageNumberLine(line)) {
        if (atEdge || line.startsWith("-") || /^halaman/i.test(line)) {
          removedSamples.add(line);
          continue;
        }
      }
      if (isKnownRunningHeader(line)) {
        removedSamples.add(line);
        continue;
      }
      if (atEdge && repeatingKeys.has(key)) {
        continue;
      }
      kept.push(line);
    }
    if (kept.length > 0) {
      cleanedPages.push(kept.join("\n"));
    }
  }

  return {
    cleanedText: cleanedPages.join("\n"),
    removedLines: [...removedSamples],
  };
}

/**
 * Memisahkan teks BATANG TUBUH dan PENJELASAN.
 * Heading `PENJELASAN` harus berdiri sendiri agar kata "penjelasan" di dalam
 * kalimat batang tubuh tidak memotong dokumen secara keliru.
 */
export function splitBodyAndExplanation(text: string): {
  bodyText: string;
  explanationText: string | null;
} {
  const lines = text.split(/\r?\n/);
  let splitIndex = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = normalizeLine(lines[i]);
    if (/^PENJELASAN$/i.test(line)) {
      const next = normalizeLine(lines[i + 1] ?? "");
      const next2 = normalizeLine(lines[i + 2] ?? "");
      // Konfirmasi khas UU Indonesia: diikuti "ATAS", "I. UMUM", atau "UMUM".
      if (
        /^ATAS\b/i.test(next) ||
        /^I\.\s*UMUM/i.test(next) ||
        /^UMUM$/i.test(next) ||
        /^I\.\s*UMUM/i.test(next2) ||
        /^UNDANG-UNDANG|^PERATURAN\s+/i.test(next)
      ) {
        splitIndex = i;
        break;
      }
      // Jika muncul di paruh kedua dokumen tanpa kata lain.
      if (i > lines.length * 0.25) {
        splitIndex = i;
        break;
      }
    }
  }

  if (splitIndex === -1) {
    return { bodyText: text, explanationText: null };
  }

  return {
    bodyText: lines.slice(0, splitIndex).join("\n"),
    explanationText: lines.slice(splitIndex + 1).join("\n"),
  };
}

/** Merapikan daftar baris isi pasal (Ayat, Huruf, Angka) agar enak dibaca. */
function formatStructuredLines(rawLines: string[]): {
  text: string;
  ayatCount: number;
} {
  const formatted: string[] = [];
  let ayatCount = 0;

  for (const rawLine of rawLines) {
    const line = normalizeLine(rawLine);
    if (!line) continue;

    // Hentikan penutupan dokumen resmi di akhir pasal terakhir.
    if (
      /^(Agar setiap orang mengetahuinya|Disahkan di|Diundangkan di|PRESIDEN REPUBLIK INDONESIA|MENTERI HUKUM)/i.test(
        line,
      )
    ) {
      break;
    }

    const ayatMatch = line.match(AYAT_REGEX);
    if (ayatMatch) {
      ayatCount += 1;
      formatted.push(`(${ayatMatch[1]}) ${ayatMatch[2]}`.trim());
      continue;
    }
    const hurufMatch = line.match(HURUF_REGEX);
    if (hurufMatch) {
      formatted.push(`  ${hurufMatch[1]}. ${hurufMatch[2]}`);
      continue;
    }
    const angkaMatch = line.match(ANGKA_REGEX);
    if (angkaMatch) {
      formatted.push(`    ${angkaMatch[1]}. ${angkaMatch[2]}`);
      continue;
    }

    if (formatted.length === 0) {
      formatted.push(line);
    } else {
      // Sambungkan baris lanjutan paragraf yang terpotong ganti baris di PDF.
      const prev = formatted[formatted.length - 1];
      if (prev.endsWith("-")) {
        formatted[formatted.length - 1] = `${prev.slice(0, -1)}${line}`;
      } else {
        formatted[formatted.length - 1] = `${prev} ${line}`;
      }
    }
  }

  return { text: formatted.join("\n").trim(), ayatCount };
}

/** Parse bagian PENJELASAN menjadi I. UMUM dan peta II. PASAL DEMI PASAL. */
export function parseExplanationSection(explanationText: string | null): {
  generalExplanation: string | null;
  byArticleKey: Map<string, string>;
} {
  const byArticleKey = new Map<string, string>();
  if (!explanationText || !explanationText.trim()) {
    return { generalExplanation: null, byArticleKey };
  }

  const lines = explanationText.split(/\r?\n/).map(normalizeLine).filter(Boolean);
  let generalStart = -1;
  let articleSectionStart = -1;

  for (let i = 0; i < lines.length; i += 1) {
    if (generalStart === -1 && /^(I\.\s*)?UMUM$/i.test(lines[i])) {
      generalStart = i + 1;
    } else if (/^(II\.\s*)?PASAL\s+DEMI\s+PASAL$/i.test(lines[i])) {
      articleSectionStart = i + 1;
      break;
    }
  }

  let generalExplanation: string | null = null;
  if (generalStart !== -1) {
    const generalEnd =
      articleSectionStart !== -1 ? articleSectionStart - 1 : lines.length;
    const generalLines = lines.slice(generalStart, generalEnd);
    const cleaned = formatStructuredLines(generalLines).text;
    generalExplanation = cleaned || null;
  }

  if (articleSectionStart !== -1) {
    let currentKey: string | null = null;
    let buffer: string[] = [];

    const flush = () => {
      if (!currentKey) return;
      const cleaned = formatStructuredLines(buffer).text;
      if (cleaned) {
        const existing = byArticleKey.get(currentKey);
        byArticleKey.set(
          currentKey,
          existing ? `${existing}\n${cleaned}` : cleaned,
        );
      }
      buffer = [];
    };

    for (let i = articleSectionStart; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^(TAMBAHAN LEMBARAN NEGARA|LEMBARAN NEGARA)/i.test(line)) {
        flush();
        currentKey = null;
        break;
      }
      const pasalMatch = line.match(PASAL_REGEX);
      if (pasalMatch) {
        flush();
        currentKey = normalizeArticleKey(pasalMatch[1]);
        continue;
      }
      const inlineMatch = line.match(PASAL_INLINE_REGEX);
      if (inlineMatch && /^(Ayat|\(|Cukup|Yang\s+dimaksud|Huruf|Ketentuan)/i.test(inlineMatch[2])) {
        flush();
        currentKey = normalizeArticleKey(inlineMatch[1]);
        buffer.push(inlineMatch[2]);
        continue;
      }
      if (currentKey) {
        buffer.push(line);
      }
    }
    flush();
  }

  return { generalExplanation, byArticleKey };
}

/**
 * Fungsi utama: menerima array teks per halaman (hasil ekstraksi PDF),
 * membersihkan header/footer berulang, memisahkan BATANG TUBUH & PENJELASAN,
 * mendeteksi BAB / Bagian / Paragraf / Pasal / Ayat / Huruf / Angka, dan
 * menautkan penjelasan ke pasal yang sesuai.
 */
export function parseIndonesianRegulationPages(pages: string[]): LegalParseResult {
  const { cleanedText, removedLines } = stripRepeatingHeadersAndFooters(pages);
  const { bodyText, explanationText } = splitBodyAndExplanation(cleanedText);
  const { generalExplanation, byArticleKey } = parseExplanationSection(explanationText);

  const lines = bodyText.split(/\r?\n/).map(normalizeLine).filter(Boolean);
  const articles: ParsedArticle[] = [];

  let currentChapter: string | null = null;
  let currentBagian: string | null = null;
  let currentParagraf: string | null = null;
  let pendingHeadingTarget: "chapter" | "bagian" | "paragraf" | null = null;
  let chapterCount = 0;

  let currentArticleNumber: string | null = null;
  let currentArticleKey: string | null = null;
  let articleBuffer: string[] = [];

  const composeSection = (): string | null => {
    const parts = [currentBagian, currentParagraf].filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : null;
  };

  const flushArticle = () => {
    if (!currentArticleNumber || !currentArticleKey) return;
    const { text, ayatCount } = formatStructuredLines(articleBuffer);
    if (text) {
      articles.push({
        article_number: currentArticleNumber,
        article_key: currentArticleKey,
        chapter: currentChapter,
        section: composeSection(),
        content: text,
        explanation: byArticleKey.get(currentArticleKey) ?? null,
        ayatCount,
      });
    }
    currentArticleNumber = null;
    currentArticleKey = null;
    articleBuffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // Hentikan bila masuk blok pengesahan di akhir batang tubuh.
    if (/^Agar setiap orang mengetahuinya/i.test(line)) {
      flushArticle();
      break;
    }

    // Jika baris sebelumnya adalah "BAB VII" tanpa judul di baris yang sama,
    // gabungkan baris judul huruf kapital berikutnya.
    if (
      pendingHeadingTarget &&
      !PASAL_REGEX.test(line) &&
      !BAB_REGEX.test(line) &&
      !BAGIAN_REGEX.test(line) &&
      !PARAGRAF_REGEX.test(line) &&
      !AYAT_REGEX.test(line) &&
      line.length <= 120
    ) {
      if (pendingHeadingTarget === "chapter") {
        currentChapter = currentChapter ? `${currentChapter} — ${line}` : line;
      } else if (pendingHeadingTarget === "bagian") {
        currentBagian = currentBagian ? `${currentBagian} — ${line}` : line;
      } else if (pendingHeadingTarget === "paragraf") {
        currentParagraf = currentParagraf ? `${currentParagraf} — ${line}` : line;
      }
      pendingHeadingTarget = null;
      continue;
    }
    pendingHeadingTarget = null;

    const babMatch = line.match(BAB_REGEX);
    if (babMatch) {
      flushArticle();
      chapterCount += 1;
      const num = babMatch[1].toUpperCase();
      const rest = babMatch[2]?.trim();
      currentChapter = rest ? `BAB ${num} — ${rest}` : `BAB ${num}`;
      currentBagian = null;
      currentParagraf = null;
      if (!rest) pendingHeadingTarget = "chapter";
      continue;
    }

    const bagianMatch = line.match(BAGIAN_REGEX);
    if (bagianMatch) {
      flushArticle();
      const rest = bagianMatch[2]?.trim();
      currentBagian = rest
        ? `Bagian ${bagianMatch[1]} — ${rest}`
        : `Bagian ${bagianMatch[1]}`;
      currentParagraf = null;
      if (!rest) pendingHeadingTarget = "bagian";
      continue;
    }

    const paragrafMatch = line.match(PARAGRAF_REGEX);
    if (paragrafMatch) {
      flushArticle();
      const rest = paragrafMatch[2]?.trim();
      currentParagraf = rest
        ? `Paragraf ${paragrafMatch[1]} — ${rest}`
        : `Paragraf ${paragrafMatch[1]}`;
      if (!rest) pendingHeadingTarget = "paragraf";
      continue;
    }

    const pasalMatch = line.match(PASAL_REGEX);
    if (pasalMatch) {
      flushArticle();
      const num = pasalMatch[1].toUpperCase();
      currentArticleNumber = `Pasal ${num}`;
      currentArticleKey = normalizeArticleKey(num);
      continue;
    }

    // Beberapa PDF menaruh "Pasal 27 (1) Setiap orang..." dalam satu baris.
    const inlinePasalMatch = line.match(PASAL_INLINE_REGEX);
    if (
      inlinePasalMatch &&
      /^(?:\(\d+[a-z]?\)|Setiap|Dalam|Untuk|Yang|Ketentuan|Pihak|Hak|Kewajiban|Pelaksanaan|Peraturan|Undang-Undang|Pada|Barang\s+siapa)/i.test(
        inlinePasalMatch[2],
      )
    ) {
      flushArticle();
      const num = inlinePasalMatch[1].toUpperCase();
      currentArticleNumber = `Pasal ${num}`;
      currentArticleKey = normalizeArticleKey(num);
      articleBuffer.push(inlinePasalMatch[2]);
      continue;
    }

    if (currentArticleNumber) {
      articleBuffer.push(line);
    }
  }
  flushArticle();

  const linkedExplanationCount = articles.filter((a) => a.explanation !== null).length;

  return {
    articles,
    generalExplanation,
    removedHeadersFooters: removedLines,
    chapterCount,
    linkedExplanationCount,
    explanationKeys: [...byArticleKey.keys()],
  };
}

/** Helper praktis ketika teks belum dipisah per halaman. */
export function parseIndonesianRegulationText(text: string): LegalParseResult {
  return parseIndonesianRegulationPages([text]);
}

// ---------- Quality Check Parser (Detektor "Pasal Bolong") ----------

export type ParseQualityIssueType =
  | "sequence_gap"
  | "duplicate_article"
  | "short_text"
  | "orphan_explanation";

export interface ParseQualityIssue {
  id: string;
  type: ParseQualityIssueType;
  severity: "warning" | "error";
  message: string;
  /** Kunci pasal yang menjadi pokok masalah (mis. "13" yang hilang). */
  articleKey: string | null;
  /** Kunci pasal yang ada di pratinjau dan sebaiknya disorot saat peringatan diklik. */
  focusArticleKey: string | null;
}

export interface ParseQualityReport {
  ok: boolean;
  totalArticles: number;
  issues: ParseQualityIssue[];
}

export interface AnalyzeParsedArticlesOptions {
  /**
   * Daftar kunci pasal yang muncul di bagian II. PASAL DEMI PASAL.
   * Dipakai untuk mendeteksi penjelasan yatim.
   */
  explanationKeys?: string[];
}

export type ParsedArticleLike = Pick<
  ParsedArticle,
  "article_number" | "content"
> &
  Partial<Pick<ParsedArticle, "article_key" | "explanation" | "ayatCount">>;

const DANGLING_WORDS = new Set([
  "dan",
  "atau",
  "serta",
  "yang",
  "untuk",
  "dengan",
  "pada",
  "dalam",
  "dari",
  "ke",
  "bahwa",
  "karena",
  "apabila",
  "sebagaimana",
  "terhadap",
  "oleh",
  "antara",
  "sebagai",
  "yaitu",
  "yakni",
  "meliputi",
  "mencakup",
]);

const SHORT_TEXT_THRESHOLD = 20;

function splitArticleKey(key: string): { base: number; suffix: string } | null {
  const match = /^(\d+)([A-Z]?)$/.exec(key.toUpperCase());
  if (!match) return null;
  return { base: Number(match[1]), suffix: match[2] };
}

function describeTruncationReason(content: string): string | null {
  const trimmed = content.trim();
  if (!trimmed) return null;
  if (/[,:;\-–—]$/.test(trimmed)) {
    const lastChar = trimmed.slice(-1);
    return `berakhir dengan tanda "${lastChar}"`;
  }
  if (/[.!?)”"\]]$/.test(trimmed)) return null;
  const lastWord =
    trimmed
      .split(/\s+/)
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z]/g, "") ?? "";
  if (DANGLING_WORDS.has(lastWord)) {
    return `berakhir dengan kata penghubung "${lastWord}"`;
  }
  return null;
}

/**
 * Menganalisis kualitas hasil parse sebelum disimpan:
 * - lompatan nomor pasal (pasal bolong), dengan dukungan pasal bersufiks huruf (27A/27B)
 * - duplikasi nomor pasal
 * - teks kosong / sangat pendek / terpotong aneh
 * - penjelasan yatim (ada di PENJELASAN tetapi pasalnya tidak ada di batang tubuh)
 */
export function analyzeParsedArticles(
  articles: ParsedArticleLike[],
  options: AnalyzeParsedArticlesOptions = {},
): ParseQualityReport {
  const issues: ParseQualityIssue[] = [];
  const keysInOrder: string[] = [];
  const keyToIndex = new Map<string, number[]>();
  const existingBases = new Set<number>();

  articles.forEach((article, index) => {
    const rawKey = article.article_key ?? normalizeArticleKey(article.article_number);
    const key = normalizeArticleKey(rawKey);
    keysInOrder.push(key);
    const indexes = keyToIndex.get(key) ?? [];
    indexes.push(index);
    keyToIndex.set(key, indexes);
    const parsed = splitArticleKey(key);
    if (parsed) existingBases.add(parsed.base);
  });

  // 1) Duplikasi nomor pasal.
  for (const [key, indexes] of keyToIndex.entries()) {
    if (indexes.length > 1) {
      issues.push({
        id: `duplicate-${key}`,
        type: "duplicate_article",
        severity: "error",
        message: `Pasal ${key} muncul ${indexes.length} kali — hapus atau perbaiki salah satu item ganda.`,
        articleKey: key,
        focusArticleKey: key,
      });
    }
  }

  // 2) Lompatan nomor pasal (pasal bolong) + 3) kualitas teks per pasal.
  let highestBase: number | null = null;
  let previousBase: number | null = null;
  articles.forEach((article, index) => {
    const rawKey = article.article_key ?? normalizeArticleKey(article.article_number);
    const key = normalizeArticleKey(rawKey);
    const parsed = splitArticleKey(key);
    const label = `Pasal ${key || "?"}`;

    if (parsed) {
      if (highestBase === null) {
        highestBase = parsed.base;
      } else if (parsed.base > highestBase) {
        const fromBase = previousBase ?? highestBase;
        for (let missing = highestBase + 1; missing < parsed.base; missing += 1) {
          if (existingBases.has(missing)) continue;
          issues.push({
            id: `gap-${missing}`,
            type: "sequence_gap",
            severity: "error",
            message: `Pasal ${missing} tampak terlewat (lompatan dari Pasal ${fromBase} ke Pasal ${parsed.base}).`,
            articleKey: String(missing),
            focusArticleKey: key,
          });
        }
        highestBase = parsed.base;
      }
      // Pasal bersufiks (27A, 27B) dengan nomor dasar sama tidak dianggap lompatan.
      previousBase = parsed.base;
    }

    const content = (article.content ?? "").trim();
    if (!content) {
      issues.push({
        id: `short-empty-${key}-${index}`,
        type: "short_text",
        severity: "error",
        message: `Teks ${label} kosong — isi manual atau hapus item ini sebelum disimpan.`,
        articleKey: key,
        focusArticleKey: key,
      });
      return;
    }

    const isExplicitRepeal = /^(?:pasal\s+\d+[a-z]?\s+)?dicabut\.?$/i.test(content);
    const compact = content.replace(/\s+/g, " ");
    const truncationReason = describeTruncationReason(content);
    if (truncationReason) {
      issues.push({
        id: `short-truncated-${key}-${index}`,
        type: "short_text",
        severity: "warning",
        message: `Teks ${label} diduga terpotong (${truncationReason}) — periksa kelanjutannya.`,
        articleKey: key,
        focusArticleKey: key,
      });
    } else if (!isExplicitRepeal && compact.length < SHORT_TEXT_THRESHOLD) {
      issues.push({
        id: `short-${key}-${index}`,
        type: "short_text",
        severity: "warning",
        message: `Teks ${label} sangat pendek (${compact.length} karakter) — periksa apakah ada bagian yang terpotong.`,
        articleKey: key,
        focusArticleKey: key,
      });
    }
  });

  // 4) Penjelasan yatim: ada di II. PASAL DEMI PASAL tetapi pasal tidak ditemukan.
  const explanationKeys = options.explanationKeys ?? [];
  const seenOrphan = new Set<string>();
  for (const rawExplanationKey of explanationKeys) {
    const key = normalizeArticleKey(rawExplanationKey);
    if (!key || seenOrphan.has(key)) continue;
    if (!keyToIndex.has(key)) {
      seenOrphan.add(key);
      issues.push({
        id: `orphan-${key}`,
        type: "orphan_explanation",
        severity: "warning",
        message: `Penjelasan Pasal ${key} ditemukan di bagian PENJELASAN, tetapi Pasal ${key} tidak ada di batang tubuh.`,
        articleKey: key,
        focusArticleKey: null,
      });
    }
  }

  return {
    ok: issues.length === 0,
    totalArticles: articles.length,
    issues,
  };
}

/**
 * Detektor kualitas text layer PDF.
 * Hitung bukan hanya rata-rata karakter per halaman, tetapi juga rasio anomali OCR
 * di dalam kata: simbol {, }, *, ", $ di tengah huruf, angka diapit huruf seperti pen5rusunan,
 * huruf kapital mendadak di tengah kata seperti negEua/perseorangEln,
 serta kemunculan pola REPUBUK/INDONESI,A.
 *
 * @param articles Daftar hasil parse dari parseIndonesianRegulationPages.
 * @param pageCounts Jumlah total halaman per artikel (opsional, untuk perhitungan rata-rata).
 * @returns Objek skor kualitas beserta kabar peringatan jika deteksi rusak.
 */
export function assessTextLayerQuality(
  articles: ParsedArticle[],
  pageCounts?: number[]
): {
  qualityScore: number; // 0-100, semakin tinggi semakin bagus
  anomalyRatio: number; // 0-1, rasio kata anomali
  warningMessage: string | null;
  /** Daftar kunci pasal yang diduga masalah (bisa kosong). */
  problematicKeys: string[];
} {
  const totalWords = articles.reduce(
    (sum, a) => sum + a.content.split(/\s+/).filter((w) => w.length > 0).length,
    0
  );
  if (totalWords === 0) {
    return { qualityScore: 0, anomalyRatio: 1, warningMessage: "Teks kosong — tidak ada konten untuk diedit.", problematicKeys: [] };
  }

  // 1) Hitung anomalikan per kata di seluruh konten pasal.
  const anomalyPatterns = [
    // Simbol di tengah huruf: pen{tsulad}, te*ts, "terobat", $gugur
    /[{$*"].{1,3}[a-zA-Z]{1,3}[{$*" ]/,
    // Angka diapit huruf: pen5rusunan, h4rum, 1satu
    /[a-zA-Z]\d+[a-zA-Z]/,
    // Huruf kapital mendadak di tengah kata: negEua, perseorangEln
    /[a-z]{2,}[A-Z][a-z]{2,}/,
  ];

  let totalAnomalyCount = 0;
  let totalChecked = 0;

  articles.forEach((article) => {
    const words = article.content.split(/\s+/).filter((w) => w.length > 0);
    totalChecked += words.length;
    words.forEach((word) => {
      let wordAnomalies = 0;
      for (const pattern of anomalyPatterns) {
        if (pattern.test(word)) {
          wordAnomalies += 1;
        }
      }
      totalAnomalyCount += wordAnomalies;
    });
  });

  const anomalyRatio = totalChecked > 0 ? totalAnomalyCount / totalChecked : 0;

  // 2) Cek kemunculan pola Lembaran Negara rusak: REPUBUK/INDONESI,A
  const lawHeaderPatterns = /REPUB[UL]{1,2}K|INDE[SN]ESI,?\s*A?/i;
  const hasLawHeaderAnomaly = articles.some((a) => lawHeaderPatterns.test(a.article_key ?? ""));

  // 3) Batas ambang: jika rasio anomali > 0.15 (15%) atau menemukan pola header hukum rusak
  const ANOMALY_THRESHOLD = 0.15;
  let qualityScore = 100;
  let warningMessage: string | null = null;
  const problematicKeys: string[] = [];

  if (anomalyRatio > ANOMALY_THRESHOLD) {
    qualityScore -= Math.round(anomalyRatio * 40); // kurangi skor drastis
    problematicKeys.push(...articles.map((a) => a.article_key ?? "?").filter(Boolean));
    warningMessage = `⚠️ Text layer PDF tampak rusak akibat OCR sumber. Detected anomaly ratio: ${(anomalyRatio * 100).toFixed(1)}%. ` +
      `Simbol aneh (${"*", "$", "}", "{}" di tengah kata), angka diapit huruf, ` +
      `atau huruf kapital mendadak terdeteksi. ` +
      `Sarankan: unggah salinan PDF yang lebih bersih atau jalankan OCR ulang dari gambar halaman.`;
  }

  if (hasLawHeaderAnomaly) {
    qualityScore -= 20;
    warningMessage = (warningMessage ?? "") + ` Pola header Lembaran Negara (REPUBUK/INDONESI,A) terdeteksi sebagai anomali OCR. `;
  }

  // Pastikan skor tidak di bawah 0
  qualityScore = Math.max(0, qualityScore);

  // Jika skor sangat rendah, pesan yang lebih tegas
  if (qualityScore < 30 && warningMessage) {
    warningMessage = `🚨 Text layer PDF terdeteksi sangat rusak (skor kualitas ${qualityScore}). ` +
      `Mungkin hasil OCR sumber tidak dapat diandalkan. ` +
      `Silakan unggah salinan PDF yang lebih bersih atau proses OCR ulang dari gambar halaman.`;
  }

  return { qualityScore, anomalyRatio, warningMessage, problematicKeys };
}
