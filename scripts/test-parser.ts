// Unit test untuk parser peraturan Indonesia (src/lib/legal-parser.ts).
// Jalankan: npm run test:parser

import assert from "node:assert/strict";
import {
  analyzeParsedArticles,
  parseIndonesianRegulationPages,
  splitBodyAndExplanation,
  stripRepeatingHeadersAndFooters,
} from "../src/lib/legal-parser.ts";

const samplePages = [
  [
    "PRESIDEN REPUBLIK INDONESIA",
    "SK No 123456 A",
    "BAB I",
    "KETENTUAN UMUM",
    "Pasal 1",
    "Dalam Undang-Undang ini yang dimaksud dengan:",
    "1. Informasi Elektronik adalah satu atau sekumpulan data elektronik.",
    "2. Transaksi Elektronik adalah perbuatan hukum menggunakan komputer.",
    "www.jdih.setneg.go.id",
    "- 1 -",
  ].join("\n"),
  [
    "PRESIDEN REPUBLIK INDONESIA",
    "SK No 123456 A",
    "BAB VII",
    "PERBUATAN YANG DILARANG",
    "Bagian Kesatu",
    "Muatan yang Melanggar Kesusilaan",
    "Paragraf 1",
    "Larangan Utama",
    "Pasal 27",
    "(1) Setiap Orang dengan sengaja dan tanpa hak mendistribusikan Informasi Elektronik.",
    "(2) Ketentuan sebagaimana dimaksud pada ayat (1) dikecualikan untuk:",
    "a. kepentingan umum; dan",
    "b. pembelaan diri.",
    "Pasal 27A",
    "Setiap Orang dengan sengaja menyerang kehormatan atau nama baik orang lain.",
    "Agar setiap orang mengetahuinya, memerintahkan pengundangan Undang-Undang ini.",
    "- 2 -",
  ].join("\n"),
  [
    "PRESIDEN REPUBLIK INDONESIA",
    "SK No 123456 A",
    "PENJELASAN",
    "ATAS",
    "UNDANG-UNDANG REPUBLIK INDONESIA",
    "I. UMUM",
    "Perkembangan teknologi informasi memerlukan pengaturan yang memberikan kepastian hukum.",
    "II. PASAL DEMI PASAL",
    "Pasal 1",
    "Cukup jelas.",
    "Pasal 27",
    "Ayat (1)",
    "Yang dimaksud dengan mendistribusikan adalah mengirimkan kepada banyak orang.",
    "Pasal 27A",
    "Ketentuan ini mengatur tindak pidana pencemaran nama baik.",
    "TAMBAHAN LEMBARAN NEGARA REPUBLIK INDONESIA NOMOR 6900",
    "- 3 -",
  ].join("\n"),
];

// 1) Strip header/footer berulang & nomor halaman.
const stripped = stripRepeatingHeadersAndFooters(samplePages);
assert.ok(!stripped.cleanedText.includes("SK No 123456 A"), "header SK harus dibuang");
assert.ok(
  !stripped.cleanedText.includes("www.jdih.setneg.go.id"),
  "footer URL JDIH harus dibuang",
);
assert.ok(!stripped.cleanedText.includes("- 1 -"), "nomor halaman harus dibuang");
assert.ok(!stripped.cleanedText.includes("- 2 -"), "nomor halaman 2 harus dibuang");
assert.ok(stripped.removedLines.length >= 3, "daftar baris terhapus terisi");

// 2) Pemisahan batang tubuh dan penjelasan.
const split = splitBodyAndExplanation(stripped.cleanedText);
assert.ok(split.bodyText.includes("Pasal 27A"), "batang tubuh memuat Pasal 27A");
assert.ok(!split.bodyText.includes("PASAL DEMI PASAL"), "batang tubuh bersih dari penjelasan");
assert.ok(
  split.explanationText?.includes("I. UMUM"),
  "bagian penjelasan memuat I. UMUM",
);

// 3) Parse penuh.
const parsed = parseIndonesianRegulationPages(samplePages);
assert.equal(parsed.chapterCount, 2, "harus mendeteksi 2 BAB");
assert.equal(parsed.articles.length, 3, "harus mendeteksi Pasal 1, 27, dan 27A");

const p1 = parsed.articles[0];
assert.equal(p1.article_number, "Pasal 1");
assert.equal(p1.chapter, "BAB I — KETENTUAN UMUM");
assert.ok(p1.content.includes("1. Informasi Elektronik"));
assert.equal(p1.explanation, "Cukup jelas.");

const p27 = parsed.articles[1];
assert.equal(p27.article_number, "Pasal 27");
assert.equal(p27.chapter, "BAB VII — PERBUATAN YANG DILARANG");
assert.ok(p27.section?.includes("Bagian Kesatu"));
assert.ok(p27.section?.includes("Paragraf 1"));
assert.equal(p27.ayatCount, 2, "Pasal 27 punya 2 ayat");
assert.ok(p27.content.includes("(1) Setiap Orang"));
assert.ok(p27.content.includes("a. kepentingan umum; dan"));
assert.ok(p27.explanation?.includes("mendistribusikan"));

const p27a = parsed.articles[2];
assert.equal(p27a.article_number, "Pasal 27A");
assert.equal(p27a.article_key, "27A");
assert.ok(p27a.explanation?.includes("pencemaran nama baik"));

assert.equal(parsed.linkedExplanationCount, 3, "seluruh 3 pasal tertaut penjelasannya");
assert.deepEqual(parsed.explanationKeys, ["1", "27", "27A"], "kunci penjelasan ikut terdeteksi");
assert.ok(
  parsed.generalExplanation?.includes("kepastian hukum"),
  "penjelasan umum terekstrak",
);

// ---------- analyzeParsedArticles (Detektor Pasal Bolong) ----------

function makeArticle(number: string, content: string) {
  return {
    article_number: `Pasal ${number}`,
    article_key: number.toUpperCase(),
    content,
    explanation: null,
    ayatCount: 0,
  };
}

// 1) Hasil bersih → ok tanpa isu.
const cleanReport = analyzeParsedArticles([
  makeArticle("1", "Ketentuan umum dalam undang-undang ini berlaku bagi setiap orang."),
  makeArticle("2", "Setiap orang wajib mematuhi ketentuan sebagaimana dimaksud dalam Pasal 1."),
]);
assert.equal(cleanReport.ok, true, "parse bersih harus ok");
assert.equal(cleanReport.issues.length, 0);

// 2) Lompatan nomor pasal: Pasal 12 langsung ke Pasal 14 → Pasal 13 hilang.
const gapReport = analyzeParsedArticles([
  makeArticle("12", "Ketentuan pertama yang cukup panjang untuk lolos pemeriksaan teks."),
  makeArticle("14", "Ketentuan kedua yang juga cukup panjang untuk lolos pemeriksaan."),
]);
assert.equal(gapReport.ok, false);
const gapIssue = gapReport.issues.find((issue) => issue.type === "sequence_gap");
assert.ok(gapIssue, "harus melaporkan lompatan pasal");
assert.equal(gapIssue?.articleKey, "13");
assert.equal(gapIssue?.focusArticleKey, "14", "fokus diarahkan ke pasal sesudah celah");
assert.ok(gapIssue?.message.includes("Pasal 13"));
assert.ok(gapIssue?.message.includes("Pasal 12"));
assert.ok(gapIssue?.message.includes("Pasal 14"));

// 3) Pasal bersufiks huruf 27, 27A, 27B, 28 tidak dianggap error urutan.
const letterReport = analyzeParsedArticles([
  makeArticle("27", "Ketentuan pokok pasal dua puluh tujuh yang cukup panjang."),
  makeArticle("27A", "Ketentuan tambahan pasal dua puluh tujuh A yang cukup panjang."),
  makeArticle("27B", "Ketentuan tambahan pasal dua puluh tujuh B yang cukup panjang."),
  makeArticle("28", "Ketentuan pasal dua puluh delapan yang cukup panjang."),
]);
assert.equal(letterReport.ok, true, "pasal bersufiks huruf tidak boleh dianggap bolong");

// 4) Duplikasi nomor pasal.
const dupReport = analyzeParsedArticles([
  makeArticle("5", "Ketentuan pertama yang cukup panjang untuk lolos pemeriksaan."),
  makeArticle("5", "Ketentuan kedua yang juga cukup panjang untuk lolos pemeriksaan."),
]);
const dupIssue = dupReport.issues.find((issue) => issue.type === "duplicate_article");
assert.ok(dupIssue, "duplikasi harus terdeteksi");
assert.equal(dupIssue?.articleKey, "5");
assert.ok(dupIssue?.message.includes("2 kali"));

// 5) Teks kosong, terpotong (koma / titik dua / kata penghubung), dan sangat pendek.
const textReport = analyzeParsedArticles([
  makeArticle("1", ""),
  makeArticle("2", "Setiap orang wajib memenuhi ketentuan sebagaimana dimaksud dalam Pasal 1,"),
  makeArticle("3", "Ketentuan lebih lanjut diatur dalam:"),
  makeArticle("4", "Setiap orang wajib mematuhi ketentuan dan"),
  makeArticle("5", "Singkat."),
  makeArticle("6", "Dicabut."),
]);
const shortIssues = textReport.issues.filter((issue) => issue.type === "short_text");
assert.equal(shortIssues.length, 5, "kosong, koma, titik dua, kata penghubung, dan sangat pendek terdeteksi; 'Dicabut.' dikecualikan");
assert.ok(shortIssues.some((issue) => issue.severity === "error" && issue.articleKey === "1"));
assert.ok(shortIssues.some((issue) => issue.message.includes('tanda ","')));
assert.ok(shortIssues.some((issue) => issue.message.includes('tanda ":"')));
assert.ok(shortIssues.some((issue) => issue.message.includes('kata penghubung "dan"')));
assert.ok(shortIssues.some((issue) => issue.message.includes("sangat pendek")));
assert.ok(!shortIssues.some((issue) => issue.articleKey === "6"), "'Dicabut.' bukan teks terpotong");

// 6) Penjelasan yatim: Penjelasan Pasal 99 ada, tapi Pasal 99 tidak ada di batang tubuh.
const orphanReport = analyzeParsedArticles(
  [
    makeArticle("1", "Ketentuan umum yang cukup panjang untuk lolos pemeriksaan teks."),
    makeArticle("2", "Ketentuan lanjutan yang cukup panjang untuk lolos pemeriksaan."),
  ],
  { explanationKeys: ["1", "2", "99"] },
);
const orphanIssue = orphanReport.issues.find((issue) => issue.type === "orphan_explanation");
assert.ok(orphanIssue, "penjelasan yatim harus terdeteksi");
assert.equal(orphanIssue?.articleKey, "99");
assert.equal(orphanIssue?.focusArticleKey, null);
assert.ok(orphanIssue?.message.includes("Pasal 99"));

// 7) Integrasi hasil parse fixture: fixture hanya memuat Pasal 1, 27, 27A,
//    sehingga celah 2..26 wajar dilaporkan, tetapi 27A tidak boleh dianggap
//    lompatan/duplikat dan penjelasan tidak yatim.
const realReport = analyzeParsedArticles(parsed.articles, {
  explanationKeys: parsed.explanationKeys,
});
assert.ok(
  realReport.issues.some((issue) => issue.type === "sequence_gap" && issue.articleKey === "2"),
  "celah setelah Pasal 1 (fixture melompat ke 27) harus terdeteksi",
);
assert.ok(
  !realReport.issues.some(
    (issue) => issue.type === "sequence_gap" && issue.articleKey === "27A",
  ),
  "Pasal 27A tidak boleh dianggap pasal bolong",
);
assert.ok(
  !realReport.issues.some(
    (issue) =>
      issue.type === "duplicate_article" ||
      issue.type === "orphan_explanation" ||
      issue.type === "short_text",
  ),
  "fixture utama tidak boleh punya duplikasi, teks terpotong, atau penjelasan yatim",
);

console.log(
  "✓ legal-parser: pembersihan header/footer, BAB/Bagian/Paragraf/Pasal 27A/Ayat/Huruf/Angka, tautan PENJELASAN, & Detektor Pasal Bolong LOLOS",
);
