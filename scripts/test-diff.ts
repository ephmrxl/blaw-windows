// Unit test ringan untuk helper diff semantik (src/lib/diff.ts).
// Jalankan: npm run test:diff

import assert from "node:assert/strict";
import { computeSemanticDiff, reconstructText } from "../src/lib/diff.ts";
import { buildSeedStatements } from "../src/lib/db-schema.ts";

// 1) Teks identik → satu operasi equal.
const same = computeSemanticDiff("rumusan pasal", "rumusan pasal");
assert.equal(same.length, 1);
assert.equal(same[0].type, "equal");

// 2) Penambahan terdeteksi + invariant rekonstruksi.
const inserted = computeSemanticDiff("rumusan lama", "rumusan lama yang baru");
assert.ok(inserted.some((op) => op.type === "insert"), "harus ada operasi insert");
assert.equal(reconstructText(inserted, "old"), "rumusan lama");
assert.equal(reconstructText(inserted, "new"), "rumusan lama yang baru");

// 3) Penghapusan terdeteksi + invariant rekonstruksi.
const removed = computeSemanticDiff("rumusan lama", "rumusan");
assert.ok(removed.some((op) => op.type === "delete"), "harus ada operasi delete");
assert.equal(reconstructText(removed, "old"), "rumusan lama");
assert.equal(reconstructText(removed, "new"), "rumusan");

// 4) Teks lama kosong → seluruhnya insert.
const fromEmpty = computeSemanticDiff("", "teks baru sama sekali");
assert.ok(fromEmpty.length > 0);
assert.ok(fromEmpty.every((op) => op.type === "insert"));
assert.equal(reconstructText(fromEmpty, "new"), "teks baru sama sekali");

// 5) Data seed nyata: pasangan UU ITE 11/2008 ↔ UU 1/2024 (Pasal 27).
const articleStatements = buildSeedStatements().filter((statement) =>
  statement.sql.includes("INSERT INTO articles"),
);
const findArticle = (id: number) =>
  articleStatements.find((statement) => statement.params[0] === id);

const oldPasal27 = findArticle(1);
const newPasal27 = findArticle(4);
assert.ok(oldPasal27 && newPasal27, "pasal seed id 1 dan 4 harus ada");

const old27 = String(oldPasal27.params[4]);
const new27 = String(newPasal27.params[4]);
const ops27 = computeSemanticDiff(old27, new27);

// Invariant: rekonstruksi dua arah harus persis sama dengan teks sumber.
assert.equal(reconstructText(ops27, "old"), old27);
assert.equal(reconstructText(ops27, "new"), new27);
// Diff semantik harus ringkas (cleanupSemantic menggabungkan perubahan kecil)
// dan memuat kedua sisi perubahan.
assert.ok(ops27.length >= 2 && ops27.length <= 10, `diff harus ringkas (dapat ${ops27.length} op)`);
assert.ok(ops27.some((op) => op.type === "delete"), "harus ada teks lama yang dihapus");
assert.ok(ops27.some((op) => op.type === "insert"), "harus ada teks baru yang ditambah");
assert.ok(ops27.every((op) => op.text.length > 0), "tidak boleh ada op kosong");

// 6) Pasangan kedua: Pasal 28.
const oldPasal28 = findArticle(2);
const newPasal28 = findArticle(5);
assert.ok(oldPasal28 && newPasal28, "pasal seed id 2 dan 5 harus ada");
const ops28 = computeSemanticDiff(String(oldPasal28.params[4]), String(newPasal28.params[4]));
assert.equal(reconstructText(ops28, "old"), String(oldPasal28.params[4]));
assert.equal(reconstructText(ops28, "new"), String(newPasal28.params[4]));
assert.ok(ops28.length >= 2 && ops28.length <= 10, `diff Pasal 28 harus ringkas (dapat ${ops28.length} op)`);

console.log("✓ computeSemanticDiff: invariant rekonstruksi, cleanup semantik, dan data seed UU ITE LOLOS");
