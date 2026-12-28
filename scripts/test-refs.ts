// Unit test untuk deteksi rujukan pasal (src/lib/article-refs.ts).
// Jalankan: npm run test:refs

import assert from "node:assert/strict";
import {
  describeArticleRef,
  extractRefSnippet,
  normalizeArticleKey,
  parseArticleRefs,
  resolveRefArticles,
  type ArticleRef,
} from "../src/lib/article-refs.ts";

const articles = [
  { id: 1, article_number: "Pasal 10", content: "(1) Ketentuan umum.\n(2) Ketentuan khusus." },
  { id: 2, article_number: "Pasal 11", content: "Isi Pasal 11." },
  { id: 3, article_number: "Pasal 12", content: "Isi Pasal 12." },
  { id: 4, article_number: "Pasal 27", content: "Isi Pasal 27." },
  { id: 5, article_number: "Pasal 27A", content: "Isi Pasal 27A." },
  { id: 6, article_number: "Pasal 45", content: "(1) Umum.\n(4) Khusus:\na. huruf a pertama;\nb. huruf b kedua;\n(5) Penutup." },
];

// 1) Normalisasi kunci.
assert.equal(normalizeArticleKey("Pasal 27A"), "27A");
assert.equal(normalizeArticleKey("pasal 45 ayat (4)"), "45AYAT(4)");

// 2) Parsing satu rujukan sederhana & huruf pasal.
const seg1 = parseArticleRefs("Pasal 27 mengatur tentang penghinaan.");
const refs1 = seg1.filter((s) => s.type === "ref");
assert.equal(refs1.length, 1);
if (refs1[0].type === "ref") {
  assert.equal(refs1[0].ref.articleKey, "27");
  assert.equal(refs1[0].ref.ayat, null);
  assert.equal(seg1.map((s) => s.text).join(""), "Pasal 27 mengatur tentang penghinaan.");
}

const seg2 = parseArticleRefs("Lihat Pasal 27A dan Pasal 45 ayat (4) huruf a.");
const refs2 = seg2.filter((s) => s.type === "ref");
assert.equal(refs2.length, 2, "harus menemukan 2 rujukan");
if (refs2[0].type === "ref" && refs2[1].type === "ref") {
  assert.equal(refs2[0].ref.articleKey, "27A");
  assert.equal(refs2[1].ref.articleKey, "45");
  assert.equal(refs2[1].ref.ayat, "4");
  assert.equal(refs2[1].ref.huruf, "a");
  assert.equal(describeArticleRef(refs2[1].ref), "Pasal 45 ayat (4) huruf a");
}

// 3) Rentang "Pasal 10 sampai dengan Pasal 12".
const seg3 = parseArticleRefs("Berlaku ketentuan Pasal 10 sampai dengan Pasal 12 dalam hal ini.");
const refs3 = seg3.filter((s) => s.type === "ref");
assert.equal(refs3.length, 1, "rentang harus menjadi satu segmen");
if (refs3[0].type === "ref") {
  assert.equal(refs3[0].ref.articleKey, "10");
  assert.equal(refs3[0].ref.rangeEndKey, "12");
  const resolved = resolveRefArticles(refs3[0].ref, articles);
  assert.deepEqual(resolved.map((a) => a.id), [1, 2, 3], "rentang 10..12 mencocokkan 10, 11, 12");
}
assert.equal(seg3.map((s) => s.text).join(""), "Berlaku ketentuan Pasal 10 sampai dengan Pasal 12 dalam hal ini.");

// 4) Rentang terbalik (12 sampai dengan 10) tidak boleh dianggap rentang rapi.
const seg4 = parseArticleRefs("Pasal 12 sampai dengan Pasal 10.");
const refs4 = seg4.filter((s) => s.type === "ref");
assert.equal(refs4.length >= 1, true);
if (refs4[0].type === "ref") {
  assert.equal(refs4[0].ref.rangeEndKey, null, "rentang terbalik tidak dipakai");
}

// 5) Tidak ada rujukan / kata mirip tidak boleh false positive.
assert.deepEqual(parseArticleRefs("Tidak ada rujukan di sini."), [
  { type: "text", text: "Tidak ada rujukan di sini." },
]);
assert.equal(parseArticleRefs("Kepasal berangkat pagi.").filter((s) => s.type === "ref").length, 0);
assert.equal(parseArticleRefs("Pasalnya sudah jelas.").filter((s) => s.type === "ref").length, 0);

// 6) Resolusi satu pasal (27A tidak boleh tertukar dengan 27).
const ref27a: ArticleRef = {
  raw: "Pasal 27A",
  articleKey: "27A",
  ayat: null,
  huruf: null,
  rangeEndKey: null,
};
assert.deepEqual(resolveRefArticles(ref27a, articles).map((a) => a.id), [5]);
const ref27: ArticleRef = { ...ref27a, articleKey: "27", raw: "Pasal 27" };
assert.deepEqual(resolveRefArticles(ref27, articles).map((a) => a.id), [4]);

// 7) Cuplikan ayat & huruf.
const refAyatHuruf: ArticleRef = {
  raw: "Pasal 45 ayat (4) huruf a",
  articleKey: "45",
  ayat: "4",
  huruf: "a",
  rangeEndKey: null,
};
const snippet = extractRefSnippet(articles[5].content, refAyatHuruf);
assert.equal(snippet.focused, true);
assert.equal(snippet.text, "a. huruf a pertama;");

const refAyatOnly = extractRefSnippet(articles[5].content, { ayat: "4", huruf: null });
assert.equal(refAyatOnly.focused, true);
assert.ok(refAyatOnly.text.startsWith("(4) Khusus:"));
assert.ok(!refAyatOnly.text.includes("(5) Penutup."));

const notFound = extractRefSnippet("Isi pasal tanpa penomoran ayat.", { ayat: "2", huruf: null });
assert.equal(notFound.focused, false);
assert.equal(notFound.text, "Isi pasal tanpa penomoran ayat.");

console.log("✓ article-refs: deteksi rujukan, huruf pasal, rentang, anti-false-positive, & cuplikan ayat/huruf LOLOS");
