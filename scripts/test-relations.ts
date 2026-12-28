// Unit test untuk Timeline Perubahan & Pohon Relasi Pelaksana (src/lib/legal-graph.ts).
// Jalankan: npm run test:relations

import assert from "node:assert/strict";
import {
  REVOKED_PARENT_WARNING,
  buildChangeTimeline,
  buildImplementationTree,
  countTreeNodes,
  formatTanggal,
  type TreeRegulationLike,
} from "../src/lib/legal-graph.ts";

// ---------- Timeline ----------
const regs = [
  { id: 1, type: "UU", number: "11", year: 2008, title: "UU ITE", status: "Diubah Sebagian", enacted_date: "2008-03-28" },
  { id: 2, type: "UU", number: "1", year: 2024, title: "UU 1/2024", status: "Berlaku", enacted_date: "2024-01-10" },
];
const timeline = buildChangeTimeline(
  regs[0],
  [
    {
      id: 1,
      source_regulation_id: 1,
      target_regulation_id: 2,
      relation_type: "diubah_oleh",
      target_title: "UU 1/2024",
      notes: "Diubah sebagian.",
    },
  ],
  [
    {
      id: 1,
      old_article_number: "Pasal 27",
      new_article_number: "Pasal 27",
      amending_regulation_id: 2,
      amending_regulation_title: "UU 1/2024",
      summary: "Rumusan diperjelas.",
    },
  ],
  regs,
);
assert.equal(timeline[0].kind, "enactment", "titik pertama adalah pengundangan awal");
assert.equal(timeline[timeline.length - 1].kind, "status", "node status selalu paling akhir");
const relationNode = timeline.find((n) => n.kind === "relation");
assert.ok(relationNode && relationNode.date === "2024-01-10");
const amendmentNode = timeline.find((n) => n.kind === "amendment");
assert.ok(amendmentNode && amendmentNode.amendmentId === 1);
// Kronologis naik: 2008 → 2024 → ... → status.
const dated = timeline.filter((n) => n.date !== null);
for (let i = 1; i < dated.length; i += 1) {
  assert.ok((dated[i - 1].date as string) <= (dated[i].date as string), "tanggal harus terurut naik");
}
assert.equal(formatTanggal("2024-01-10"), "10 Jan 2024");
assert.equal(formatTanggal(null), "Tanggal tidak tercatat");

// ---------- Pohon pelaksana + peringatan induk dicabut ----------
const treeRegs: TreeRegulationLike[] = [
  { id: 10, type: "UU", number: "1", year: 2020, title: "Induk Dicabut", status: "Dicabut" },
  { id: 11, type: "PP", number: "2", year: 2021, title: "PP Pelaksana", status: "Berlaku" },
  { id: 12, type: "Perpres", number: "3", year: 2022, title: "Perpres Turunan", status: "Berlaku" },
  { id: 13, type: "Permen", number: "4", year: 2023, title: "Permen Turunan", status: "Berlaku" },
];
// Relasi melaksanakan: source = pelaksana, target = induk.
const treeRelations = [
  { id: 1, source_regulation_id: 11, target_regulation_id: 10, relation_type: "melaksanakan" },
  { id: 2, source_regulation_id: 12, target_regulation_id: 11, relation_type: "melaksanakan" },
  { id: 3, source_regulation_id: 13, target_regulation_id: 12, relation_type: "melaksanakan" },
];
const tree = buildImplementationTree(13, treeRegs, treeRelations);
assert.ok(tree, "pohon harus terbentuk");
assert.equal(tree.regulation.id, 10, "akar tertinggi ditemukan dari peraturan aktif");
assert.equal(tree.warning, null, "akar sendiri tidak diberi peringatan");
const pp = tree.children[0];
assert.equal(pp.regulation.id, 11);
assert.equal(pp.warning, REVOKED_PARENT_WARNING, "turunan langsung induk dicabut dapat peringatan");
const perpres = pp.children[0];
assert.equal(perpres.warning, REVOKED_PARENT_WARNING, "peringatan menurun ke cucu");
const permen = perpres.children[0];
assert.equal(permen.warning, REVOKED_PARENT_WARNING);
assert.equal(countTreeNodes(tree), 4);

// Induk Berlaku → tidak ada peringatan.
const okTree = buildImplementationTree(12, [
  { ...treeRegs[1], status: "Berlaku" },
  { ...treeRegs[2] },
  { ...treeRegs[3] },
], [
  { id: 1, source_regulation_id: 11, target_regulation_id: 10, relation_type: "melaksanakan" },
  { id: 2, source_regulation_id: 12, target_regulation_id: 11, relation_type: "melaksanakan" },
]);
assert.equal(okTree?.warning, null);
assert.equal(okTree?.children[0].warning, null);

// ---------- Anti-cycle ----------
const cyclicRegs: TreeRegulationLike[] = [
  { id: 21, type: "UU", number: "A", year: 2020, title: "A", status: "Berlaku" },
  { id: 22, type: "PP", number: "B", year: 2021, title: "B", status: "Berlaku" },
  { id: 23, type: "Perpres", number: "C", year: 2022, title: "C", status: "Berlaku" },
];
// Siklus A→B→C→A (source melaksanakan target).
const cyclicRelations = [
  { id: 1, source_regulation_id: 22, target_regulation_id: 21, relation_type: "melaksanakan" },
  { id: 2, source_regulation_id: 23, target_regulation_id: 22, relation_type: "melaksanakan" },
  { id: 3, source_regulation_id: 21, target_regulation_id: 23, relation_type: "melaksanakan" },
];
let cyclicTree: ReturnType<typeof buildImplementationTree> = null;
assert.doesNotThrow(() => {
  cyclicTree = buildImplementationTree(21, cyclicRegs, cyclicRelations);
}, "siklus relasi tidak boleh menyebabkan infinite loop / stack overflow");
assert.ok(cyclicTree, "pohon tetap terbentuk dari siklus");
assert.ok(countTreeNodes(cyclicTree) <= 3, "node tidak boleh berulang tanpa batas");
function findCycleFlag(node: NonNullable<ReturnType<typeof buildImplementationTree>>): boolean {
  return node.cycleDetected || node.children.some(findCycleFlag);
}
assert.equal(findCycleFlag(cyclicTree), true, "relasi melingkar harus ditandai cycleDetected");

// Regulasi tanpa relasi melaksanakan → pohon satu node.
const solo = buildImplementationTree(21, [cyclicRegs[0]], []);
assert.equal(solo?.regulation.id, 21);
assert.equal(solo?.children.length, 0);
assert.equal(buildImplementationTree(999, cyclicRegs, []), null);

// Relasi non-melaksanakan tidak memengaruhi pohon pelaksana.
const nonImpl = buildImplementationTree(21, cyclicRegs, [
  { id: 1, source_regulation_id: 22, target_regulation_id: 21, relation_type: "diubah_oleh" },
]);
assert.equal(nonImpl?.children.length, 0);

console.log("✓ legal-graph: timeline kronologis, pohon pelaksana, peringatan induk dicabut, & anti-cycle LOLOS");
