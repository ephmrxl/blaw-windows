// Unit test untuk formatter sitasi hukum Indonesia (src/lib/citation.ts).
// Jalankan: npm run test:citation

import assert from "node:assert/strict";
import {
  buildArticleCopyText,
  formatBibliography,
  formatFootnote,
  type CitationRegulation,
} from "../src/lib/citation.ts";

const uuIteLengkap: CitationRegulation = {
  type: "UU",
  number: "11",
  year: 2008,
  title: "Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik",
  ln_info: "LN RI Tahun 2008 No. 58",
  tln_info: "TLN No. 4843",
};

const uuTanpaMetadata: CitationRegulation = {
  type: "UU",
  number: "27",
  year: 2022,
  title: "Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi",
  ln_info: null,
  tln_info: "   ",
};

// 1) Footnote lengkap dengan pasal, ayat, pengubah, LN, TLN.
const fnLengkap = formatFootnote(uuIteLengkap, {
  articleNumber: "Pasal 27",
  ayat: "1",
  amendedBy: ["Undang-Undang Nomor 1 Tahun 2024"],
});
assert.equal(
  fnLengkap,
  "Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik, sebagaimana telah diubah dengan Undang-Undang Nomor 1 Tahun 2024, Pasal 27 ayat (1), LN RI Tahun 2008 No. 58, TLN No. 4843.",
);

// 2) Footnote tanpa LN, TLN, maupun pengubah — tidak boleh ada koma ganda / kurung kosong.
const fnRingkas = formatFootnote(uuTanpaMetadata, {
  articleNumber: "4",
});
assert.equal(
  fnRingkas,
  "Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi, Pasal 4.",
);
assert.ok(!fnRingkas.includes(", ,"));
assert.ok(!fnRingkas.includes("()"));
assert.ok(!fnRingkas.includes(".."));

// 3) Footnote dengan banyak peraturan pengubah.
const fnBanyak = formatFootnote(uuIteLengkap, {
  articleNumber: "Pasal 28",
  amendedBy: [
    "Undang-Undang Nomor 19 Tahun 2016",
    "Undang-Undang Nomor 1 Tahun 2024",
  ],
});
assert.ok(
  fnBanyak.includes(
    "sebagaimana telah diubah beberapa kali terakhir dengan Undang-Undang Nomor 1 Tahun 2024",
  ),
);

// 4) Daftar Pustaka lengkap vs tanpa LN/TLN.
const dpLengkap = formatBibliography(uuIteLengkap);
assert.equal(
  dpLengkap,
  "Indonesia. Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik. LN RI Tahun 2008 No. 58, TLN No. 4843.",
);

const dpKosong = formatBibliography(uuTanpaMetadata, { amendedBy: [] });
assert.equal(
  dpKosong,
  "Indonesia. Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi.",
);
assert.ok(!dpKosong.includes(".."));
assert.ok(!dpKosong.includes(",."));

// 5) Daftar Pustaka hanya LN (tanpa TLN).
const dpLnOnly = formatBibliography({
  ...uuIteLengkap,
  tln_info: null,
});
assert.equal(
  dpLnOnly,
  "Indonesia. Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik. LN RI Tahun 2008 No. 58.",
);

// 6) buildArticleCopyText untuk semua mode.
const article = {
  article_number: "Pasal 27",
  content: "Setiap orang dengan sengaja dan tanpa hak mendistribusikan informasi elektronik.",
};
assert.equal(
  buildArticleCopyText("text-only", uuIteLengkap, article),
  "Pasal 27\nSetiap orang dengan sengaja dan tanpa hak mendistribusikan informasi elektronik.",
);
assert.ok(
  buildArticleCopyText("text-and-footnote", uuIteLengkap, article).includes(
    "Footnote: Undang-Undang Nomor 11 Tahun 2008",
  ),
);
assert.equal(
  buildArticleCopyText("footnote-only", uuTanpaMetadata, article),
  "Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi, Pasal 27.",
);
assert.equal(
  buildArticleCopyText("bibliography", uuTanpaMetadata, article),
  "Indonesia. Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi.",
);

// 7) Fallback judul bila title kosong.
assert.equal(
  formatFootnote({ type: "PP", number: "71", year: 2019, title: "" }),
  "PP Nomor 71 Tahun 2019.",
);

console.log("✓ citation: Footnote, Daftar Pustaka, dan mode salin 1-klik LOLOS");
