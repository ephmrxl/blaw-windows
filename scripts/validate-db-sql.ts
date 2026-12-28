// Verifikasi skema Blaw! terhadap mesin SQLite sungguhan (node:sqlite).
// Menjalankan: migrasi (2x untuk uji idempoten), seed, trigger FTS5,
// sanitizer kueri, dan query pencarian yang sama dengan runtime aplikasi.
//
// Jalankan: npm run test:db

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  MIGRATION_STATEMENTS,
  buildMissingRegulationColumnMigrations,
  buildSeedStatements,
  sanitizeFtsQuery,
} from "../src/lib/db-schema.ts";

const db = new DatabaseSync(":memory:");

// PRAGMA yang sama dengan runtime aplikasi.
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

// 1) Migrasi — jalankan dua kali untuk membuktikan idempoten.
for (const statement of MIGRATION_STATEMENTS) {
  db.exec(statement);
}
for (const statement of MIGRATION_STATEMENTS) {
  db.exec(statement);
}
console.log("✓ Migrasi idempoten (2x jalan, tanpa error)");

// 2) Pra-syarat seed: database harus kosong.
const regCountBefore = db
  .prepare("SELECT COUNT(*) AS count FROM regulations")
  .get() as { count: number };
assert.equal(regCountBefore.count, 0, "regulations harus kosong sebelum seed");

// 3) Seed deterministik.
for (const { sql, params } of buildSeedStatements()) {
  db.prepare(sql).run(...params);
}
const regCount = db
  .prepare("SELECT COUNT(*) AS count FROM regulations")
  .get() as { count: number };
assert.equal(regCount.count, 5, "harus ada 5 peraturan seed");

const articleCount = db
  .prepare("SELECT COUNT(*) AS count FROM articles")
  .get() as { count: number };
assert.equal(articleCount.count, 8, "harus ada 8 pasal seed");

const glossaryCount = db
  .prepare("SELECT COUNT(*) AS count FROM glossary")
  .get() as { count: number };
assert.ok(glossaryCount.count >= 10, "kamus minimal 10 istilah");

const decisionCount = db
  .prepare("SELECT COUNT(*) AS count FROM decisions")
  .get() as { count: number };
assert.equal(decisionCount.count, 2, "harus ada 2 putusan seed");
const decisionLinkCount = db
  .prepare("SELECT COUNT(*) AS count FROM decision_article_links")
  .get() as { count: number };
assert.ok(decisionLinkCount.count >= 3, "putusan seed tertaut ke peraturan/pasal");
console.log(
  `✓ Seed: ${regCount.count} peraturan, ${articleCount.count} pasal, ${glossaryCount.count} istilah kamus, ${decisionCount.count} putusan`,
);

// 4) Status peraturan sesuai spesifikasi.
const statusRows = db
  .prepare("SELECT status, COUNT(*) AS count FROM regulations GROUP BY status")
  .all() as { status: string; count: number }[];
const statusMap = new Map(statusRows.map((row) => [row.status, row.count]));
assert.equal(statusMap.get("Diubah Sebagian"), 1, "1 peraturan Diubah Sebagian");
assert.equal(statusMap.get("Berlaku")! >= 1, true, "minimal 1 peraturan Berlaku");
assert.equal(statusMap.get("Dicabut"), 1, "1 peraturan Dicabut");
console.log("✓ Status peraturan lengkap (Diubah Sebagian / Berlaku / Dicabut)");

// 5) Relasi & pasangan amendment untuk Diff Viewer.
const relationCount = db
  .prepare("SELECT COUNT(*) AS count FROM regulation_relations")
  .get() as { count: number };
assert.ok(relationCount.count >= 2, "minimal 2 relasi peraturan");

const amendmentCount = db
  .prepare("SELECT COUNT(*) AS count FROM article_amendments")
  .get() as { count: number };
assert.ok(amendmentCount.count >= 2, "minimal 2 pasangan amendment");

// 6) Pasal berstatus Terdampak Putusan MK.
const mkArticle = db
  .prepare(
    "SELECT COUNT(*) AS count FROM articles WHERE status = 'Terdampak Putusan MK'",
  )
  .get() as { count: number };
assert.ok(mkArticle.count >= 1, "minimal 1 pasal Terdampak Putusan MK");
console.log("✓ Relasi, amendment, dan pasal Terdampak Putusan MK ada");

// 7) Trigger FTS5 tersinkron otomatis saat INSERT.
const ftsArticleCount = db
  .prepare("SELECT COUNT(*) AS count FROM articles_fts")
  .get() as { count: number };
assert.equal(ftsArticleCount.count, 8, "articles_fts tersinkron (8 baris)");

const ftsRegCount = db
  .prepare("SELECT COUNT(*) AS count FROM regulations_fts")
  .get() as { count: number };
assert.equal(ftsRegCount.count, 5, "regulations_fts tersinkron (5 baris)");

const ftsGlossaryCount = db
  .prepare("SELECT COUNT(*) AS count FROM glossary_fts")
  .get() as { count: number };
assert.equal(ftsGlossaryCount.count, glossaryCount.count, "glossary_fts sinkron");

const ftsDecisionCount = db
  .prepare("SELECT COUNT(*) AS count FROM decisions_fts")
  .get() as { count: number };
assert.equal(ftsDecisionCount.count, 2, "decisions_fts tersinkron (2 baris)");

// Trigger decisions_fts: INSERT → MATCH; UPDATE → indeks berubah; DELETE → hilang.
db.prepare(
  `INSERT INTO decisions (id, case_number, court, year, title, ratio_decidendi)
   VALUES (90, '99/PUU-TEST/2026', 'MK', 2026, 'Uji FTS Putusan', 'ratio khusus zirkonia legal')`,
).run();
const decisionInsertHit = db
  .prepare("SELECT COUNT(*) AS count FROM decisions_fts WHERE decisions_fts MATCH '\"zirkonia\"'")
  .get() as { count: number };
assert.equal(decisionInsertHit.count, 1, "trigger INSERT decisions_fts mengindeks ratio");

db.prepare(
  "UPDATE decisions SET ratio_decidendi = 'ratio khusus nefelibata legal' WHERE id = 90",
).run();
const oldTokenHit = db
  .prepare("SELECT COUNT(*) AS count FROM decisions_fts WHERE decisions_fts MATCH '\"zirkonia\"'")
  .get() as { count: number };
const newTokenHit = db
  .prepare("SELECT COUNT(*) AS count FROM decisions_fts WHERE decisions_fts MATCH '\"nefelibata\"'")
  .get() as { count: number };
assert.equal(oldTokenHit.count, 0, "trigger UPDATE decisions_fts menghapus token lama");
assert.equal(newTokenHit.count, 1, "trigger UPDATE decisions_fts mengindeks token baru");

db.prepare("DELETE FROM decisions WHERE id = 90").run();
const deletedTokenHit = db
  .prepare("SELECT COUNT(*) AS count FROM decisions_fts WHERE decisions_fts MATCH '\"nefelibata\"'")
  .get() as { count: number };
assert.equal(deletedTokenHit.count, 0, "trigger DELETE decisions_fts menghapus dari indeks");
console.log("✓ Trigger FTS5 decisions (INSERT/UPDATE/DELETE) tersinkron");

// Trigger UPDATE: ubah satu pasal, indeks harus ikut berubah.
db.exec(
  "UPDATE articles SET content = 'rumusan baru tentang penghinaan terhadap nama baik' WHERE id = 4",
);
const updatedHit = db
  .prepare("SELECT COUNT(*) AS count FROM articles_fts WHERE articles_fts MATCH '\"rumusan\"'")
  .get() as { count: number };
assert.equal(updatedHit.count, 1, "trigger UPDATE memperbarui indeks FTS");

// Trigger DELETE: hapus satu pasal, indeks harus berkurang.
db.exec("DELETE FROM articles WHERE id = 7");
const afterDeleteCount = db
  .prepare("SELECT COUNT(*) AS count FROM articles_fts")
  .get() as { count: number };
assert.equal(afterDeleteCount.count, 7, "trigger DELETE menghapus dari indeks FTS");
console.log("✓ Trigger FTS5 (INSERT/UPDATE/DELETE) tersinkron");

// 8) Sanitizer kueri FTS5.
assert.equal(sanitizeFtsQuery("11/2008"), '"11" AND "2008"');
assert.equal(sanitizeFtsQuery("pasal (27) - UU"), '"pasal" AND "27" AND "UU"');
assert.equal(sanitizeFtsQuery('""((()))""'), null);
assert.equal(sanitizeFtsQuery("   "), null);
console.log("✓ Sanitizer kueri FTS5 (operator - / ( ) aman)");

// 9) Query pencarian persis seperti runtime aplikasi.
function searchRegulations(raw: string): string[] {
  const sanitized = sanitizeFtsQuery(raw);
  if (!sanitized) return [];
  const rows = db
    .prepare(
      `SELECT r.title FROM regulations_fts
       JOIN regulations r ON r.id = regulations_fts.rowid
       WHERE regulations_fts MATCH ? ORDER BY rank LIMIT 5`,
    )
    .all(sanitized) as { title: string }[];
  return rows.map((row) => row.title);
}

function searchArticles(raw: string): number {
  const sanitized = sanitizeFtsQuery(raw);
  if (!sanitized) return 0;
  const row = db
    .prepare("SELECT COUNT(*) AS count FROM articles_fts WHERE articles_fts MATCH ?")
    .get(sanitized) as { count: number };
  return row.count;
}

function searchGlossary(raw: string): string[] {
  const sanitized = sanitizeFtsQuery(raw);
  if (!sanitized) return [];
  const rows = db
    .prepare(
      "SELECT g.term FROM glossary_fts JOIN glossary g ON g.id = glossary_fts.rowid WHERE glossary_fts MATCH ? LIMIT 5",
    )
    .all(sanitized) as { term: string }[];
  return rows.map((row) => row.term);
}

const iteHits = searchRegulations("11/2008");
assert.ok(
  iteHits.some((title) => title.includes("Informasi dan Transaksi Elektronik")),
  "'11/2008' harus menemukan UU ITE",
);

const narkobaHits = searchRegulations("narkotika");
assert.ok(narkobaHits.length >= 1, "'narkotika' harus menemukan peraturan terkait");

const penghinaanHits = searchArticles("penghinaan");
assert.ok(penghinaanHits >= 2, "'penghinaan' harus menemukan >= 2 pasal");

const onrechtmatigeHits = searchGlossary("onrechtmatige daad");
assert.equal(
  onrechtmatigeHits.length,
  1,
  "'onrechtmatige daad' harus menemukan 1 istilah kamus",
);

const diacriticHits = searchGlossary("fictie");
assert.ok(diacriticHits.length >= 1, "pencarian tanpa diakritik tetap menemukan 'Fictie legal'");
console.log(
  `✓ Pencarian FTS5: UU ITE via '11/2008', pasal via 'penghinaan', kamus via 'onrechtmatige daad'`,
);

// 10) Query relasi & amendment (dipakai halaman detail peraturan).
const detailRows = db
  .prepare(
    `SELECT am.id, oa.article_number AS old_number, na.article_number AS new_number,
            ar.title AS amending_title
     FROM article_amendments am
     JOIN articles oa ON oa.id = am.old_article_id
     JOIN articles na ON na.id = am.new_article_id
     JOIN regulations ar ON ar.id = am.amending_regulation_id
     WHERE oa.regulation_id = 1 ORDER BY am.id ASC`,
  )
  .all() as { old_number: string; new_number: string; amending_title: string }[];
assert.equal(detailRows.length, 2, "UU 11/2008 punya 2 pasangan amendment");
assert.ok(
  detailRows.every((row) => row.amending_title.includes("Nomor 1 Tahun 2024")),
  "amendment terhubung ke UU 1/2024",
);
console.log("✓ Query detail peraturan (relasi + amendment) berjalan benar");

// 11) Uji pembersihan eksplisit tanpa orphan rows saat PRAGMA foreign_keys = OFF
//     (meniru skenario koneksi lain di pool sqlx).
db.exec("PRAGMA foreign_keys = OFF;");
db.prepare("INSERT INTO annotations (article_id, quote, note, color) VALUES (1, 'q', 'n', 'yellow')").run();
db.prepare("DELETE FROM folder_items WHERE folder_id = 1").run();
db.prepare("DELETE FROM course_folders WHERE id = 1").run();
const orphanFolderItems = db
  .prepare("SELECT COUNT(*) AS count FROM folder_items WHERE folder_id = 1")
  .get() as { count: number };
assert.equal(orphanFolderItems.count, 0, "tidak boleh ada orphan folder_items");

// Hapus peraturan id=1 dengan urutan pembersihan eksplisit yang sama seperti deleteRegulationSafe().
db.prepare(
  `DELETE FROM decision_article_links
   WHERE regulation_id = 1
      OR article_id IN (SELECT id FROM articles WHERE regulation_id = 1)`,
).run();
db.prepare(
  "DELETE FROM annotations WHERE article_id IN (SELECT id FROM articles WHERE regulation_id = 1)",
).run();
db.prepare(
  `DELETE FROM article_amendments
   WHERE amending_regulation_id = 1
      OR old_article_id IN (SELECT id FROM articles WHERE regulation_id = 1)
      OR new_article_id IN (SELECT id FROM articles WHERE regulation_id = 1)`,
).run();
db.prepare(
  "DELETE FROM regulation_relations WHERE source_regulation_id = 1 OR target_regulation_id = 1",
).run();
db.prepare("DELETE FROM folder_items WHERE item_type = 'regulation' AND ref_id = 1").run();
db.prepare("DELETE FROM articles WHERE regulation_id = 1").run();
db.prepare("DELETE FROM regulations WHERE id = 1").run();

const orphanAnnotations = db
  .prepare("SELECT COUNT(*) AS count FROM annotations WHERE article_id NOT IN (SELECT id FROM articles)")
  .get() as { count: number };
const orphanAmendments = db
  .prepare(
    `SELECT COUNT(*) AS count FROM article_amendments
     WHERE old_article_id NOT IN (SELECT id FROM articles)
        OR new_article_id NOT IN (SELECT id FROM articles)`,
  )
  .get() as { count: number };
const orphanRelations = db
  .prepare(
    `SELECT COUNT(*) AS count FROM regulation_relations
     WHERE source_regulation_id NOT IN (SELECT id FROM regulations)
        OR target_regulation_id NOT IN (SELECT id FROM regulations)`,
  )
  .get() as { count: number };
const orphanArticles = db
  .prepare("SELECT COUNT(*) AS count FROM articles WHERE regulation_id NOT IN (SELECT id FROM regulations)")
  .get() as { count: number };
assert.equal(orphanAnnotations.count, 0, "tidak boleh ada orphan annotations");
assert.equal(orphanAmendments.count, 0, "tidak boleh ada orphan article_amendments");
assert.equal(orphanRelations.count, 0, "tidak boleh ada orphan regulation_relations");
assert.equal(orphanArticles.count, 0, "tidak boleh ada orphan articles");

const orphanDecisionLinksByReg = db
  .prepare(
    `SELECT COUNT(*) AS count FROM decision_article_links
     WHERE regulation_id NOT IN (SELECT id FROM regulations)`,
  )
  .get() as { count: number };
const orphanDecisionLinksByArticle = db
  .prepare(
    `SELECT COUNT(*) AS count FROM decision_article_links
     WHERE article_id IS NOT NULL AND article_id NOT IN (SELECT id FROM articles)`,
  )
  .get() as { count: number };
assert.equal(orphanDecisionLinksByReg.count, 0, "tidak boleh ada orphan link ke peraturan");
assert.equal(orphanDecisionLinksByArticle.count, 0, "tidak boleh ada orphan link ke pasal");

// Hapus pasal 8 (tertaut ke putusan 2) dengan urutan deleteArticleSafe().
db.prepare("DELETE FROM decision_article_links WHERE article_id = 8").run();
db.prepare("DELETE FROM annotations WHERE article_id = 8").run();
db.prepare("DELETE FROM article_amendments WHERE old_article_id = 8 OR new_article_id = 8").run();
db.prepare("DELETE FROM articles WHERE id = 8").run();
// Hapus putusan 2 dengan urutan deleteDecisionSafe().
db.prepare("DELETE FROM decision_article_links WHERE decision_id = 2").run();
db.prepare("DELETE FROM decisions WHERE id = 2").run();
const orphanLinksAfterArticleAndDecision = db
  .prepare(
    `SELECT COUNT(*) AS count FROM decision_article_links
     WHERE decision_id NOT IN (SELECT id FROM decisions)
        OR regulation_id NOT IN (SELECT id FROM regulations)
        OR (article_id IS NOT NULL AND article_id NOT IN (SELECT id FROM articles))`,
  )
  .get() as { count: number };
assert.equal(
  orphanLinksAfterArticleAndDecision.count,
  0,
  "hapus pasal/putusan tidak boleh menyisakan orphan decision_article_links",
);
const remainingDecisions = db
  .prepare("SELECT COUNT(*) AS count FROM decisions")
  .get() as { count: number };
assert.equal(remainingDecisions.count, 1, "putusan lain tetap ada setelah putusan 2 dihapus");
console.log("✓ Pembersihan eksplisit bebas orphan rows (meski foreign_keys OFF di koneksi pool)");

// 12) Uji migrasi idempoten ALTER TABLE untuk DB lama (simulasi skema Sesi 2 tanpa kolom online).
const legacyDb = new DatabaseSync(":memory:");
legacyDb.exec(
  `CREATE TABLE regulations (id INTEGER PRIMARY KEY, type TEXT NOT NULL, number TEXT NOT NULL, year INTEGER NOT NULL, title TEXT NOT NULL);`,
);
const colsBefore = legacyDb
  .prepare("PRAGMA table_info(regulations);")
  .all() as { name: string }[];
const alters1 = buildMissingRegulationColumnMigrations(colsBefore.map((c) => c.name));
assert.equal(alters1.length, 3, "harus menambahkan 3 kolom online pada DB lama");
for (const sql of alters1) legacyDb.exec(sql);
const colsAfter = legacyDb
  .prepare("PRAGMA table_info(regulations);")
  .all() as { name: string }[];
const alters2 = buildMissingRegulationColumnMigrations(colsAfter.map((c) => c.name));
assert.equal(alters2.length, 0, "migrasi kedua harus no-op (idempoten)");
legacyDb.close();
console.log("✓ Migrasi idempoten kolom online (source_provider, source_url, last_checked_at) LOLOS");

db.close();
console.log("\nSemua verifikasi database LOLOS ✅");
