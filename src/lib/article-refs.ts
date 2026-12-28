// Helper murni untuk mendeteksi rujukan pasal di dalam teks peraturan
// (mis. "Pasal 27", "Pasal 27A", "Pasal 27 ayat (1)", "Pasal 45 ayat (4) huruf a",
// dan rentang "Pasal 10 sampai dengan Pasal 12").
// Tanpa dependensi Tauri/DOM sehingga diuji lewat scripts/test-refs.ts.

export interface ArticleRef {
  /** Teks mentah rujukan, mis. "Pasal 27 ayat (1)". */
  raw: string;
  /** Kunci pasal tanpa awalan "Pasal" & spasi, huruf besar: "27" / "27A". */
  articleKey: string;
  /** Nomor ayat (tanpa tanda kurung) bila disebut, mis. "1". */
  ayat: string | null;
  /** Huruf rujukan (mis. "a") bila disebut. */
  huruf: string | null;
  /** Kunci akhir rentang (mis. "12") untuk "Pasal 10 sampai dengan Pasal 12". */
  rangeEndKey: string | null;
}

export type ArticleRefSegment =
  | { type: "text"; text: string }
  | { type: "ref"; text: string; ref: ArticleRef };

const BASE_REF_RE =
  /\bPasal\s+(\d+[A-Za-z]?)(?:\s+ayat\s*\((\d+[a-z]?)\))?(?:\s+huruf\s+([a-z]))?/gi;

const RANGE_TAIL_RE =
  /^\s+(?:sampai(?:\s+dengan)?|hingga)\s+Pasal\s+(\d+[A-Za-z]?)(?:\s+ayat\s*\((\d+[a-z]?)\))?/i;

/** Normalisasi nomor pasal menjadi kunci pembanding: "Pasal 27A" -> "27A". */
export function normalizeArticleKey(raw: string): string {
  return raw
    .replace(/^pasal\s+/i, "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

function numericPart(key: string): number {
  const digits = key.replace(/\D/g, "");
  return digits ? Number(digits) : Number.NaN;
}

/**
 * Memecah teks menjadi segmen teks biasa dan segmen rujukan pasal.
 * Mengembalikan satu elemen teks bila tidak ada rujukan sama sekali.
 */
export function parseArticleRefs(text: string): ArticleRefSegment[] {
  const segments: ArticleRefSegment[] = [];
  if (!text) return segments;

  const re = new RegExp(BASE_REF_RE.source, "gi");
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const baseEnd = start + match[0].length;
    const startKey = normalizeArticleKey(match[1]);
    const ayat = match[2] ? match[2].toLowerCase() : null;
    const huruf = match[3] ? match[3].toLowerCase() : null;

    let end = baseEnd;
    let rangeEndKey: string | null = null;
    const tailMatch = RANGE_TAIL_RE.exec(text.slice(baseEnd));
    if (tailMatch) {
      const candidateEnd = normalizeArticleKey(tailMatch[1]);
      const startNum = numericPart(startKey);
      const endNum = numericPart(candidateEnd);
      if (
        Number.isFinite(startNum) &&
        Number.isFinite(endNum) &&
        endNum >= startNum
      ) {
        rangeEndKey = candidateEnd;
        end = baseEnd + tailMatch[0].length;
        re.lastIndex = end;
      }
    }

    if (start > lastIndex) {
      segments.push({ type: "text", text: text.slice(lastIndex, start) });
    }
    const raw = text.slice(start, end);
    segments.push({
      type: "ref",
      text: raw,
      ref: {
        raw,
        articleKey: startKey,
        ayat,
        huruf,
        rangeEndKey,
      },
    });
    lastIndex = end;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", text: text.slice(lastIndex) });
  }
  return segments;
}

/**
 * Mencari pasal-pasal yang dirujuk di koleksi artikel peraturan aktif.
 * Rentang "Pasal 10 sampai dengan Pasal 12" mengembalikan semua pasal bernomor
 * 10..12 yang ada.
 */
export function resolveRefArticles<T extends { id: number; article_number: string }>(
  ref: ArticleRef,
  articles: T[],
): T[] {
  if (ref.rangeEndKey) {
    const startNum = numericPart(ref.articleKey);
    const endNum = numericPart(ref.rangeEndKey);
    return articles.filter((article) => {
      const key = normalizeArticleKey(article.article_number);
      // Rentang sederhana hanya untuk nomor pasal murni (mis. 10..12).
      if (!/^\d+$/.test(key)) return false;
      const num = Number(key);
      return num >= startNum && num <= endNum;
    });
  }
  const wanted = ref.articleKey;
  return articles.filter(
    (article) => normalizeArticleKey(article.article_number) === wanted,
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Mengambil cuplikan teks yang relevan dari isi pasal: bagian ayat/huruf yang
 * dirujuk bila ada (mis. ayat (1) huruf a), atau seluruh isi pasal bila tidak.
 */
export function extractRefSnippet(
  content: string,
  ref: Pick<ArticleRef, "ayat" | "huruf">,
): { text: string; focused: boolean } {
  const lines = content.split(/\r?\n/);
  if (ref.ayat) {
    const ayatRe = new RegExp(`^\\s*\\(${escapeRegex(ref.ayat)}\\)`);
    const startIdx = lines.findIndex((line) => ayatRe.test(line));
    if (startIdx >= 0) {
      let endIdx = lines.length;
      for (let i = startIdx + 1; i < lines.length; i += 1) {
        if (/^\s*\(\d+[a-z]?\)/.test(lines[i])) {
          endIdx = i;
          break;
        }
      }
      let block = lines.slice(startIdx, endIdx);
      if (ref.huruf) {
        const hurufRe = new RegExp(`^\\s*${escapeRegex(ref.huruf)}\\.`);
        const hIdx = block.findIndex((line) => hurufRe.test(line));
        if (hIdx >= 0) {
          let hEnd = block.length;
          for (let i = hIdx + 1; i < block.length; i += 1) {
            if (/^\s*[a-z]\./.test(block[i])) {
              hEnd = i;
              break;
            }
          }
          block = block.slice(hIdx, hEnd);
        }
      }
      return { text: block.join("\n").trim(), focused: true };
    }
  }
  if (ref.huruf) {
    const hurufRe = new RegExp(`^\\s*${escapeRegex(ref.huruf)}\\.`);
    const hIdx = lines.findIndex((line) => hurufRe.test(line));
    if (hIdx >= 0) {
      return { text: lines[hIdx].trim(), focused: true };
    }
  }
  return { text: content.trim(), focused: false };
}

/** Ringkasan label rujukan untuk ditampilkan di popover. */
export function describeArticleRef(ref: ArticleRef): string {
  const base = `Pasal ${ref.articleKey}${ref.rangeEndKey ? ` sampai dengan Pasal ${ref.rangeEndKey}` : ""}`;
  const ayat = ref.ayat ? ` ayat (${ref.ayat})` : "";
  const huruf = ref.huruf ? ` huruf ${ref.huruf}` : "";
  return `${base}${ayat}${huruf}`;
}
