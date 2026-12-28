import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import {
  MIGRATION_STATEMENTS,
  buildDecisionSeedStatements,
  buildMissingRegulationColumnMigrations,
  buildSeedStatements,
  sanitizeFtsQuery,
} from "./db-schema";
import { relationLabel } from "./legal";

export { sanitizeFtsQuery };

// ---------- Tipe domain ----------

export type RegulationStatus =
  | "Berlaku"
  | "Diubah Sebagian"
  | "Dicabut"
  | "Terdampak Putusan MK";

export type ArticleStatus =
  | "Berlaku"
  | "Diubah"
  | "Dicabut"
  | "Terdampak Putusan MK";

export interface Regulation {
  id: number;
  type: string;
  number: string;
  year: number;
  title: string;
  about: string | null;
  enacted_date: string | null;
  ln_info: string | null;
  tln_info: string | null;
  status: RegulationStatus;
  pdf_url: string | null;
  local_pdf_path: string | null;
  pdf_size_bytes: number | null;
  is_pdf_downloaded: number;
  source_provider?: string | null;
  source_url?: string | null;
  last_checked_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Article {
  id: number;
  regulation_id: number;
  chapter: string | null;
  section: string | null;
  article_number: string;
  sort_order: number;
  content: string;
  explanation: string | null;
  status: ArticleStatus;
}

export interface RegulationRelation {
  id: number;
  source_regulation_id: number;
  target_regulation_id: number;
  relation_type: string;
  notes: string | null;
  target_title?: string;
}

export interface ArticleAmendment {
  id: number;
  old_article_id: number;
  new_article_id: number;
  amending_regulation_id: number;
  change_type: string;
  summary: string | null;
  old_article_number?: string;
  old_content?: string;
  new_article_number?: string;
  new_content?: string;
  amending_regulation_title?: string;
}

export interface CourseFolder {
  id: number;
  name: string;
  semester: string | null;
  color: string | null;
  created_at: string;
  item_count?: number;
}

export interface FolderItem {
  id: number;
  folder_id: number;
  item_type: string;
  ref_id: number;
  added_at: string;
  regulation_title?: string;
}

export interface Annotation {
  id: number;
  article_id: number;
  quote: string | null;
  note: string | null;
  color: string | null;
  created_at: string;
}

export interface GlossaryTerm {
  id: number;
  term: string;
  language: string;
  definition: string;
  category: string | null;
}

export type DecisionCourt = "MK" | "MA" | "PT" | "PN" | "Lainnya";

export interface Decision {
  id: number;
  case_number: string;
  court: string;
  year: number | null;
  decision_date: string | null;
  parties: string | null;
  title: string;
  short_facts: string | null;
  ratio_decidendi: string | null;
  ruling: string | null;
  pdf_url: string | null;
  local_pdf_path: string | null;
  tags: string | null;
  created_at: string;
  updated_at: string;
}

export interface DecisionArticleLink {
  id: number;
  decision_id: number;
  regulation_id: number;
  article_id: number | null;
  notes: string | null;
  regulation_title?: string;
  regulation_type?: string;
  regulation_number?: string;
  regulation_year?: number;
  article_number?: string | null;
}

export interface DecisionWithLinks extends Decision {
  links: DecisionArticleLink[];
}

export type DbStatus = "loading" | "ready" | "unavailable" | "error";

export type Selection =
  | { kind: "regulation"; id: number }
  | { kind: "article"; id: number }
  | { kind: "glossary"; id: number }
  | { kind: "decision"; id: number };

// ---------- Koneksi & inisialisasi ----------

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let dbPromise: Promise<Database | null> | null = null;

/**
 * Mengembalikan koneksi database (singleton). Di luar konteks Tauri
 * (mis. preview browser biasa) fungsi ini resolve ke `null` tanpa melempar
 * error, sehingga UI dapat menampilkan fallback yang aman.
 */
export function getDb(): Promise<Database | null> {
  if (!isTauriRuntime()) return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = initDatabase().catch((error) => {
      dbPromise = null;
      console.error("Gagal membuka database Blaw!:", error);
      throw error;
    });
  }
  return dbPromise;
}

export interface StorageConfigInfo {
  active_root: string;
  default_root: string;
  pdfs_dir: string;
  is_custom: boolean;
  mode: "dev" | "release" | string;
}

export async function getStorageConfig(): Promise<StorageConfigInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<StorageConfigInfo>("get_storage_config");
}

export async function setCustomStorageDir(
  path: string | null,
): Promise<StorageConfigInfo> {
  return invoke<StorageConfigInfo>("set_custom_storage_dir", { path });
}

async function initDatabase(): Promise<Database> {
  // Path absolut dari command Rust `ensure_storage_dir`:
  // - Mode dev: <CWD>/BlawData
  // - Mode release (packaged): <app_local_data_dir>/BlawData (atau folder kustom)
  // Seluruh path absolut dinormalisasi ke slash maju agar aman bagi URL sqlite:.
  let connectionString = "sqlite:blaw.db";
  try {
    const storageDir = await invoke<string>("ensure_storage_dir");
    const normalized = storageDir
      .replace(/^\\\\\?\\/, "")
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    connectionString = `sqlite:${normalized}/blaw.db`;
  } catch (error) {
    console.warn(
      "ensure_storage_dir gagal; memakai lokasi default AppConfig:",
      error,
    );
  }

  const db = await Database.load(connectionString);
  await db.execute("PRAGMA journal_mode = WAL;");
  await db.execute("PRAGMA foreign_keys = ON;");
  for (const statement of MIGRATION_STATEMENTS) {
    await db.execute(statement);
  }
  await ensureRegulationOnlineColumns(db);
  await seedIfEmpty(db);
  await seedDecisionsIfEmpty(db);
  await repairLegacyGlossaryTypo(db);
  return db;
}

/**
 * Migrasi idempoten untuk blaw.db lama: cek PRAGMA table_info(regulations)
 * sebelum menjalankan ALTER TABLE agar database Sesi 2–6 tidak pernah error.
 */
async function ensureRegulationOnlineColumns(db: Database): Promise<void> {
  const columns = await db.select<{ name: string }[]>(
    "PRAGMA table_info(regulations);",
  );
  const statements = buildMissingRegulationColumnMigrations(
    columns.map((column) => column.name),
  );
  for (const sql of statements) {
    await db.execute(sql);
  }
}

/** Perbaiki entri seed lama 'Meetnode' → 'Onrechtmatige daad' pada DB yang sudah ada. */
async function repairLegacyGlossaryTypo(db: Database): Promise<void> {
  await db.execute(
    `UPDATE glossary
     SET term = 'Onrechtmatige daad',
         language = 'Belanda',
         definition = 'Perbuatan melawan hukum yang menimbulkan kerugian bagi pihak lain sehingga mewajibkan pelaku mengganti kerugian.',
         category = 'Hukum Perdata'
     WHERE id = 1 AND lower(term) = 'meetnode'`,
  );
}

/** Seed deterministik — hanya berjalan jika tabel regulations masih kosong. */
async function seedIfEmpty(db: Database): Promise<void> {
  const rows = await db.select<{ count: number }[]>(
    "SELECT COUNT(*) AS count FROM regulations",
  );
  if ((rows[0]?.count ?? 0) > 0) return;
  for (const { sql, params } of buildSeedStatements()) {
    await db.execute(sql, params);
  }
}

/**
 * Seed Bank Putusan berjalan terpisah agar database lama (Sesi 2–8) yang sudah
 * berisi peraturan tetapi belum punya tabel putusan tetap mendapat 2 contoh
 * putusan tanpa menimpa data pengguna. Tautan hanya dibuat ke peraturan/pasal
 * yang benar-benar masih ada.
 */
async function seedDecisionsIfEmpty(db: Database): Promise<void> {
  const rows = await db.select<{ count: number }[]>(
    "SELECT COUNT(*) AS count FROM decisions",
  );
  if ((rows[0]?.count ?? 0) > 0) return;
  const [regRows, artRows] = await Promise.all([
    db.select<{ id: number }[]>("SELECT id FROM regulations"),
    db.select<{ id: number }[]>("SELECT id FROM articles"),
  ]);
  if (regRows.length === 0) return;
  const statements = buildDecisionSeedStatements({
    availableRegulationIds: regRows.map((row) => row.id),
    availableArticleIds: artRows.map((row) => row.id),
  });
  for (const { sql, params } of statements) {
    await db.execute(sql, params);
  }
}

// ---------- Pencarian FTS5 ----------

export interface RegulationHit {
  regulation: Regulation;
  snippet: string;
}

export interface ArticleHit {
  article: Article;
  regulationTitle: string;
  snippet: string;
}

export interface GlossaryHit {
  term: GlossaryTerm;
  snippet: string;
}

export interface DecisionHit {
  decision: Decision;
  snippet: string;
}

export interface PaletteResults {
  regulations: RegulationHit[];
  articles: ArticleHit[];
  glossary: GlossaryHit[];
  decisions: DecisionHit[];
}

const EMPTY_RESULTS: PaletteResults = {
  regulations: [],
  articles: [],
  glossary: [],
  decisions: [],
};

export async function searchAll(
  rawQuery: string,
  limitPerGroup = 5,
): Promise<PaletteResults | null> {
  const db = await getDb();
  if (!db) return null;

  const query = sanitizeFtsQuery(rawQuery);
  if (!query) return EMPTY_RESULTS;

  const [regulations, articles, glossary, decisions] = await Promise.all([
    (async (): Promise<RegulationHit[]> => {
      try {
        const rows = await db.select<(Regulation & { snippet: string })[]>(
          `SELECT r.*, snippet(regulations_fts, 0, '', '', ' … ', 8) AS snippet
           FROM regulations_fts
           JOIN regulations r ON r.id = regulations_fts.rowid
           WHERE regulations_fts MATCH ?
           ORDER BY rank
           LIMIT ?`,
          [query, limitPerGroup],
        );
        return rows.map((row) => {
          const { snippet, ...regulation } = row;
          return { regulation, snippet };
        });
      } catch (error) {
        console.warn("Pencarian peraturan gagal:", error);
        return [];
      }
    })(),
    (async (): Promise<ArticleHit[]> => {
      try {
        const rows = await db.select<
          (Article & { regulation_title: string; snippet: string })[]
        >(
          `SELECT a.*, r.title AS regulation_title,
                  snippet(articles_fts, 1, '', '', ' … ', 10) AS snippet
           FROM articles_fts
           JOIN articles a ON a.id = articles_fts.rowid
           JOIN regulations r ON r.id = a.regulation_id
           WHERE articles_fts MATCH ?
           ORDER BY rank
           LIMIT ?`,
          [query, limitPerGroup],
        );
        return rows.map((row) => {
          const { snippet, regulation_title, ...article } = row;
          return { article, regulationTitle: regulation_title, snippet };
        });
      } catch (error) {
        console.warn("Pencarian pasal gagal:", error);
        return [];
      }
    })(),
    (async (): Promise<GlossaryHit[]> => {
      try {
        const rows = await db.select<(GlossaryTerm & { snippet: string })[]>(
          `SELECT g.*, snippet(glossary_fts, 1, '', '', ' … ', 10) AS snippet
           FROM glossary_fts
           JOIN glossary g ON g.id = glossary_fts.rowid
           WHERE glossary_fts MATCH ?
           ORDER BY rank
           LIMIT ?`,
          [query, limitPerGroup],
        );
        return rows.map((row) => {
          const { snippet, ...term } = row;
          return { term, snippet };
        });
      } catch (error) {
        console.warn("Pencarian kamus gagal:", error);
        return [];
      }
    })(),
    (async (): Promise<DecisionHit[]> => {
      try {
        const rows = await db.select<(Decision & { snippet: string })[]>(
          `SELECT d.*, snippet(decisions_fts, 4, '', '', ' … ', 10) AS snippet
           FROM decisions_fts
           JOIN decisions d ON d.id = decisions_fts.rowid
           WHERE decisions_fts MATCH ?
           ORDER BY rank
           LIMIT ?`,
          [query, limitPerGroup],
        );
        return rows.map((row) => {
          const { snippet, ...decision } = row;
          return {
            decision,
            snippet: snippet || decision.short_facts || decision.title,
          };
        });
      } catch (error) {
        console.warn("Pencarian putusan gagal:", error);
        return [];
      }
    })(),
  ]);

  return { regulations, articles, glossary, decisions };
}

// ---------- Query tabel untuk UI ----------

export async function listRegulations(): Promise<Regulation[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<Regulation[]>(
    "SELECT * FROM regulations ORDER BY year DESC, id ASC",
  );
}

export async function getRegulation(id: number): Promise<Regulation | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select<Regulation[]>(
    "SELECT * FROM regulations WHERE id = ?",
    [id],
  );
  return rows[0] ?? null;
}

export async function listArticles(regulationId: number): Promise<Article[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<Article[]>(
    "SELECT * FROM articles WHERE regulation_id = ? ORDER BY sort_order ASC, id ASC",
    [regulationId],
  );
}

export async function getArticle(id: number): Promise<Article | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select<Article[]>(
    "SELECT * FROM articles WHERE id = ?",
    [id],
  );
  return rows[0] ?? null;
}

export async function getAmendmentsForRegulation(
  regulationId: number,
): Promise<ArticleAmendment[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<ArticleAmendment[]>(
    `SELECT am.*,
            oa.article_number AS old_article_number,
            oa.content AS old_content,
            na.article_number AS new_article_number,
            na.content AS new_content,
            ar.title AS amending_regulation_title
     FROM article_amendments am
     JOIN articles oa ON oa.id = am.old_article_id
     JOIN articles na ON na.id = am.new_article_id
     JOIN regulations ar ON ar.id = am.amending_regulation_id
     WHERE oa.regulation_id = ?
     ORDER BY am.id ASC`,
    [regulationId],
  );
}

export async function getRelationsForRegulation(
  regulationId: number,
): Promise<RegulationRelation[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<RegulationRelation[]>(
    `SELECT rr.*, t.title AS target_title
     FROM regulation_relations rr
     JOIN regulations t ON t.id = rr.target_regulation_id
     WHERE rr.source_regulation_id = ?
     ORDER BY rr.id ASC`,
    [regulationId],
  );
}

export async function listGlossary(): Promise<GlossaryTerm[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<GlossaryTerm[]>("SELECT * FROM glossary ORDER BY term ASC");
}

export async function listCourseFolders(): Promise<CourseFolder[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<CourseFolder[]>(
    `SELECT f.*, (SELECT COUNT(*) FROM folder_items fi WHERE fi.folder_id = f.id) AS item_count
     FROM course_folders f
     ORDER BY f.name ASC`,
  );
}

export async function listFolderItems(folderId: number): Promise<FolderItem[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<FolderItem[]>(
    `SELECT fi.*, r.title AS regulation_title
     FROM folder_items fi
     LEFT JOIN regulations r ON r.id = fi.ref_id AND fi.item_type = 'regulation'
     WHERE fi.folder_id = ?
     ORDER BY fi.id ASC`,
    [folderId],
  );
}

// ---------- Tautan perubahan (article_amendments) ----------

export interface AmendmentInput {
  old_article_id: number;
  new_article_id: number;
  amending_regulation_id: number;
  change_type: string;
  summary: string | null;
}

export async function insertAmendment(input: AmendmentInput): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    "INSERT INTO article_amendments (old_article_id, new_article_id, amending_regulation_id, change_type, summary) VALUES (?, ?, ?, ?, ?)",
    [
      input.old_article_id,
      input.new_article_id,
      input.amending_regulation_id,
      input.change_type,
      input.summary,
    ],
  );
}

export async function isAmendmentLinked(
  oldArticleId: number,
  newArticleId: number,
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db.select<{ count: number }[]>(
    "SELECT COUNT(*) AS count FROM article_amendments WHERE old_article_id = ? AND new_article_id = ?",
    [oldArticleId, newArticleId],
  );
  return (rows[0]?.count ?? 0) > 0;
}

export interface RegulationCardMeta {
  amendmentCount: number;
  relationChips: string[];
}

/** Ringkasan relasi cepat untuk kartu daftar peraturan (perpustakaan). */
export async function getRegulationCardMeta(): Promise<
  Record<number, RegulationCardMeta>
> {
  const db = await getDb();
  if (!db) return {};
  const [amendmentRows, relationRows] = await Promise.all([
    db.select<{ regulation_id: number; count: number }[]>(
      `SELECT oa.regulation_id AS regulation_id, COUNT(*) AS count
       FROM article_amendments am
       JOIN articles oa ON oa.id = am.old_article_id
       GROUP BY oa.regulation_id`,
    ),
    db.select<{ regulation_id: number; relation_type: string; count: number }[]>(
      `SELECT source_regulation_id AS regulation_id, relation_type, COUNT(*) AS count
       FROM regulation_relations
       GROUP BY source_regulation_id, relation_type`,
    ),
  ]);
  const meta: Record<number, RegulationCardMeta> = {};
  for (const row of amendmentRows) {
    const entry = (meta[row.regulation_id] ??= {
      amendmentCount: 0,
      relationChips: [],
    });
    entry.amendmentCount = row.count;
  }
  for (const row of relationRows) {
    const entry = (meta[row.regulation_id] ??= {
      amendmentCount: 0,
      relationChips: [],
    });
    entry.relationChips.push(
      `${relationLabel(row.relation_type)} ${row.count} peraturan`,
    );
  }
  return meta;
}

// ---------- Kolom PDF pada regulations ----------

export interface RegulationPdfUpdate {
  pdf_url: string | null;
  local_pdf_path: string;
  pdf_size_bytes: number;
}

export async function updateRegulationPdf(
  regulationId: number,
  update: RegulationPdfUpdate,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `UPDATE regulations
     SET pdf_url = ?, local_pdf_path = ?, pdf_size_bytes = ?, is_pdf_downloaded = 1,
         updated_at = datetime('now')
     WHERE id = ?`,
    [update.pdf_url, update.local_pdf_path, update.pdf_size_bytes, regulationId],
  );
}

/**
 * Reset kolom PDF setelah file fisik dihapus. Sesuai aturan wajib:
 * HANYA kolom file yang di-reset — teks pasal, relasi, catatan, dan
 * highlight tetap utuh (tidak ada baris tabel lain yang disentuh).
 */
export async function resetRegulationPdfByPath(
  localPdfPath: string,
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.execute(
    `UPDATE regulations
     SET local_pdf_path = NULL, pdf_size_bytes = 0, is_pdf_downloaded = 0,
         updated_at = datetime('now')
     WHERE local_pdf_path = ?`,
    [localPdfPath],
  );
}

export interface NewRegulationInput {
  title: string;
  type: string;
  number: string;
  year: number;
}

/** Menambah entri peraturan baru (mis. dari PDF yang diunduh/dimpor). */
export async function createRegulation(input: NewRegulationInput): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const result = await db.execute(
    `INSERT INTO regulations (type, number, year, title, status)
     VALUES (?, ?, ?, ?, 'Berlaku')`,
    [input.type.trim() || "UU", input.number.trim(), input.year, input.title.trim()],
  );
  return result.lastInsertId ?? 0;
}

// ---------- CRUD Anotasi (highlight multi-warna & catatan Markdown) ----------

export interface AnnotationDetail extends Annotation {
  article_number: string;
  article_content: string;
  regulation_id: number;
  regulation_title: string;
}

export interface CreateAnnotationInput {
  article_id: number;
  quote?: string | null;
  note?: string | null;
  color?: string | null;
}

export interface UpdateAnnotationInput {
  quote?: string | null;
  note?: string | null;
  color?: string | null;
}

export async function listAnnotationsForArticle(
  articleId: number,
): Promise<Annotation[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<Annotation[]>(
    "SELECT * FROM annotations WHERE article_id = ? ORDER BY created_at DESC, id DESC",
    [articleId],
  );
}

export async function listAnnotationsForRegulation(
  regulationId: number,
): Promise<AnnotationDetail[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<AnnotationDetail[]>(
    `SELECT an.*,
            a.article_number,
            a.content AS article_content,
            a.regulation_id,
            r.title AS regulation_title
     FROM annotations an
     JOIN articles a ON a.id = an.article_id
     JOIN regulations r ON r.id = a.regulation_id
     WHERE a.regulation_id = ?
     ORDER BY a.sort_order ASC, an.created_at DESC, an.id DESC`,
    [regulationId],
  );
}

export async function listAllAnnotations(): Promise<AnnotationDetail[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<AnnotationDetail[]>(
    `SELECT an.*,
            a.article_number,
            a.content AS article_content,
            a.regulation_id,
            r.title AS regulation_title
     FROM annotations an
     JOIN articles a ON a.id = an.article_id
     JOIN regulations r ON r.id = a.regulation_id
     ORDER BY an.created_at DESC, an.id DESC`,
  );
}

export async function createAnnotation(
  input: CreateAnnotationInput,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const result = await db.execute(
    `INSERT INTO annotations (article_id, quote, note, color)
     VALUES (?, ?, ?, ?)`,
    [
      input.article_id,
      input.quote?.trim() || null,
      input.note?.trim() || null,
      input.color || "yellow",
    ],
  );
  return result.lastInsertId ?? 0;
}

export async function updateAnnotation(
  id: number,
  input: UpdateAnnotationInput,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `UPDATE annotations
     SET quote = ?, note = ?, color = ?
     WHERE id = ?`,
    [input.quote?.trim() || null, input.note?.trim() || null, input.color || "yellow", id],
  );
}

export async function deleteAnnotation(id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("DELETE FROM annotations WHERE id = ?", [id]);
}

// ---------- CRUD Folder Mata Kuliah & folder_items ----------

export interface CourseFolderInput {
  name: string;
  semester?: string | null;
  color?: string | null;
}

export async function createCourseFolder(
  input: CourseFolderInput,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const result = await db.execute(
    `INSERT INTO course_folders (name, semester, color)
     VALUES (?, ?, ?)`,
    [input.name.trim(), input.semester?.trim() || null, input.color || "#2563EB"],
  );
  return result.lastInsertId ?? 0;
}

export async function updateCourseFolder(
  id: number,
  input: CourseFolderInput,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `UPDATE course_folders SET name = ?, semester = ?, color = ? WHERE id = ?`,
    [input.name.trim(), input.semester?.trim() || null, input.color || "#2563EB", id],
  );
}

/**
 * Hapus satu pasal beserta data anak terkait secara eksplisit (aman meskipun
 * koneksi lain pada pool sqlx tidak mengaktifkan PRAGMA foreign_keys).
 */
export async function deleteArticleSafe(articleId: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("PRAGMA foreign_keys = ON;");
  // Lepaskan tautan Bank Putusan yang menunjuk pasal ini lebih dulu.
  await db.execute(
    "DELETE FROM decision_article_links WHERE article_id = ?",
    [articleId],
  );
  await db.execute("DELETE FROM annotations WHERE article_id = ?", [articleId]);
  await db.execute(
    "DELETE FROM article_amendments WHERE old_article_id = ? OR new_article_id = ?",
    [articleId, articleId],
  );
  await db.execute("DELETE FROM articles WHERE id = ?", [articleId]);
}

/**
 * Hapus satu peraturan beserta seluruh data anak (annotations, article_amendments,
 * articles, regulation_relations, dan folder_items) secara berurutan agar tidak
 * pernah meninggalkan baris yatim (orphan rows) pada pool sqlx.
 */
export async function deleteRegulationSafe(regulationId: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("PRAGMA foreign_keys = ON;");
  // Lepaskan tautan Bank Putusan (putusan tetap ada, hanya tautannya yang dibersihkan).
  await db.execute(
    `DELETE FROM decision_article_links
     WHERE regulation_id = ?
        OR article_id IN (SELECT id FROM articles WHERE regulation_id = ?)`,
    [regulationId, regulationId],
  );
  await db.execute(
    `DELETE FROM annotations
     WHERE article_id IN (SELECT id FROM articles WHERE regulation_id = ?)`,
    [regulationId],
  );
  await db.execute(
    `DELETE FROM article_amendments
     WHERE amending_regulation_id = ?
        OR old_article_id IN (SELECT id FROM articles WHERE regulation_id = ?)
        OR new_article_id IN (SELECT id FROM articles WHERE regulation_id = ?)`,
    [regulationId, regulationId, regulationId],
  );
  await db.execute(
    "DELETE FROM regulation_relations WHERE source_regulation_id = ? OR target_regulation_id = ?",
    [regulationId, regulationId],
  );
  await db.execute(
    "DELETE FROM folder_items WHERE item_type = 'regulation' AND ref_id = ?",
    [regulationId],
  );
  await db.execute("DELETE FROM articles WHERE regulation_id = ?", [regulationId]);
  await db.execute("DELETE FROM regulations WHERE id = ?", [regulationId]);
}

export async function deleteCourseFolder(id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("PRAGMA foreign_keys = ON;");
  await db.execute("DELETE FROM folder_items WHERE folder_id = ?", [id]);
  await db.execute("DELETE FROM course_folders WHERE id = ?", [id]);
}

export async function listRegulationsInFolder(
  folderId: number,
): Promise<Regulation[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<Regulation[]>(
    `SELECT r.*
     FROM folder_items fi
     JOIN regulations r ON r.id = fi.ref_id
     WHERE fi.folder_id = ? AND fi.item_type = 'regulation'
     ORDER BY r.year DESC, r.id ASC`,
    [folderId],
  );
}

export async function addRegulationToFolder(
  folderId: number,
  regulationId: number,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const existing = await db.select<{ count: number }[]>(
    `SELECT COUNT(*) AS count FROM folder_items
     WHERE folder_id = ? AND item_type = 'regulation' AND ref_id = ?`,
    [folderId, regulationId],
  );
  if ((existing[0]?.count ?? 0) > 0) return;
  await db.execute(
    `INSERT INTO folder_items (folder_id, item_type, ref_id)
     VALUES (?, 'regulation', ?)`,
    [folderId, regulationId],
  );
}

export async function removeRegulationFromFolder(
  folderId: number,
  regulationId: number,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `DELETE FROM folder_items
     WHERE folder_id = ? AND item_type = 'regulation' AND ref_id = ?`,
    [folderId, regulationId],
  );
}

export async function removeFolderItem(itemId: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("DELETE FROM folder_items WHERE id = ?", [itemId]);
}

export async function getFolderIdsForRegulation(
  regulationId: number,
): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select<{ folder_id: number }[]>(
    `SELECT folder_id FROM folder_items
     WHERE item_type = 'regulation' AND ref_id = ?`,
    [regulationId],
  );
  return rows.map((row) => row.folder_id);
}

/** Peta regulationId → daftar folder_id yang menampungnya. */
export async function getRegulationFolderMap(): Promise<Record<number, number[]>> {
  const db = await getDb();
  if (!db) return {};
  const rows = await db.select<{ folder_id: number; ref_id: number }[]>(
    `SELECT folder_id, ref_id FROM folder_items WHERE item_type = 'regulation'`,
  );
  const map: Record<number, number[]> = {};
  for (const row of rows) {
    (map[row.ref_id] ??= []).push(row.folder_id);
  }
  return map;
}

/** Peta folderId → Set<regulationId> untuk filter halaman Catatan Kuliah. */
export async function getFolderRegulationMap(): Promise<Record<number, number[]>> {
  const db = await getDb();
  if (!db) return {};
  const rows = await db.select<{ folder_id: number; ref_id: number }[]>(
    `SELECT folder_id, ref_id FROM folder_items WHERE item_type = 'regulation'`,
  );
  const map: Record<number, number[]> = {};
  for (const row of rows) {
    (map[row.folder_id] ??= []).push(row.ref_id);
  }
  return map;
}

// ---------- CRUD Kamus Hukum & FTS5 ----------

export interface GlossaryTermInput {
  term: string;
  language: string;
  definition: string;
  category?: string | null;
}

export async function searchGlossaryFts(
  rawQuery: string,
  limit = 20,
): Promise<GlossaryTerm[]> {
  const db = await getDb();
  if (!db) return [];
  const query = sanitizeFtsQuery(rawQuery);
  if (!query) return listGlossary();
  try {
    return await db.select<GlossaryTerm[]>(
      `SELECT g.*
       FROM glossary_fts
       JOIN glossary g ON g.id = glossary_fts.rowid
       WHERE glossary_fts MATCH ?
       ORDER BY rank
       LIMIT ?`,
      [query, limit],
    );
  } catch (error) {
    console.warn("Pencarian glossary_fts gagal:", error);
    return [];
  }
}

export async function createGlossaryTerm(
  input: GlossaryTermInput,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const result = await db.execute(
    `INSERT INTO glossary (term, language, definition, category)
     VALUES (?, ?, ?, ?)`,
    [
      input.term.trim(),
      input.language.trim() || "Latin",
      input.definition.trim(),
      input.category?.trim() || null,
    ],
  );
  return result.lastInsertId ?? 0;
}

export async function updateGlossaryTerm(
  id: number,
  input: GlossaryTermInput,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `UPDATE glossary SET term = ?, language = ?, definition = ?, category = ?
     WHERE id = ?`,
    [
      input.term.trim(),
      input.language.trim() || "Latin",
      input.definition.trim(),
      input.category?.trim() || null,
      id,
    ],
  );
}

export async function deleteGlossaryTerm(id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("DELETE FROM glossary WHERE id = ?", [id]);
}

// ---------- Penyimpanan hasil parse PDF → articles ----------

export interface ArticleSafetyStats {
  totalArticles: number;
  annotatedCount: number;
  amendedCount: number;
  protectedCount: number;
}

export async function getRegulationArticleSafetyStats(
  regulationId: number,
): Promise<ArticleSafetyStats> {
  const db = await getDb();
  if (!db) {
    return { totalArticles: 0, annotatedCount: 0, amendedCount: 0, protectedCount: 0 };
  }
  const [totalRows, annotatedRows, amendedRows, protectedRows] = await Promise.all([
    db.select<{ count: number }[]>(
      "SELECT COUNT(*) AS count FROM articles WHERE regulation_id = ?",
      [regulationId],
    ),
    db.select<{ count: number }[]>(
      `SELECT COUNT(DISTINCT a.id) AS count
       FROM articles a
       JOIN annotations an ON an.article_id = a.id
       WHERE a.regulation_id = ?`,
      [regulationId],
    ),
    db.select<{ count: number }[]>(
      `SELECT COUNT(DISTINCT a.id) AS count
       FROM articles a
       JOIN article_amendments am
         ON am.old_article_id = a.id OR am.new_article_id = a.id
       WHERE a.regulation_id = ?`,
      [regulationId],
    ),
    db.select<{ count: number }[]>(
      `SELECT COUNT(*) AS count
       FROM articles a
       WHERE a.regulation_id = ?
         AND (
           EXISTS (SELECT 1 FROM annotations an WHERE an.article_id = a.id)
           OR EXISTS (
             SELECT 1 FROM article_amendments am
             WHERE am.old_article_id = a.id OR am.new_article_id = a.id
           )
           OR EXISTS (
             SELECT 1 FROM decision_article_links dl WHERE dl.article_id = a.id
           )
         )`,
      [regulationId],
    ),
  ]);
  return {
    totalArticles: totalRows[0]?.count ?? 0,
    annotatedCount: annotatedRows[0]?.count ?? 0,
    amendedCount: amendedRows[0]?.count ?? 0,
    protectedCount: protectedRows[0]?.count ?? 0,
  };
}

export interface SaveParsedArticleInput {
  chapter: string | null;
  section: string | null;
  article_number: string;
  content: string;
  explanation: string | null;
  status?: ArticleStatus;
}

export type SaveParsedMode = "append" | "replace-unannotated";

export interface SaveParsedResult {
  inserted: number;
  deleted: number;
  keptProtected: number;
}

/**
 * Menyimpan hasil parse PDF ke tabel `articles`. Trigger SQLite `articles_ai`
 * & `articles_ad` otomatis memperbarui indeks FTS5 (`articles_fts`).
 *
 * - `append`: menambah pasal baru di akhir `sort_order`.
 * - `replace-unannotated`: menghapus HANYA pasal yang belum punya anotasi
 *   maupun relasi perubahan (`article_amendments`), lalu menyisipkan pasal baru.
 */
export async function saveParsedArticles(
  regulationId: number,
  items: SaveParsedArticleInput[],
  mode: SaveParsedMode,
): Promise<SaveParsedResult> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");

  let deleted = 0;
  let keptProtected = 0;
  let startOrder = 0;

  if (mode === "replace-unannotated") {
    const stats = await getRegulationArticleSafetyStats(regulationId);
    keptProtected = stats.protectedCount;
    const deletableRows = await db.select<{ id: number }[]>(
      `SELECT a.id FROM articles a
       WHERE a.regulation_id = ?
         AND NOT EXISTS (SELECT 1 FROM annotations an WHERE an.article_id = a.id)
         AND NOT EXISTS (
           SELECT 1 FROM article_amendments am
           WHERE am.old_article_id = a.id OR am.new_article_id = a.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM decision_article_links dl WHERE dl.article_id = a.id
         )`,
      [regulationId],
    );
    deleted = deletableRows.length;
    await db.execute("PRAGMA foreign_keys = ON;");
    for (const row of deletableRows) {
      await db.execute(
        "DELETE FROM decision_article_links WHERE article_id = ?",
        [row.id],
      );
      await db.execute("DELETE FROM annotations WHERE article_id = ?", [row.id]);
      await db.execute(
        "DELETE FROM article_amendments WHERE old_article_id = ? OR new_article_id = ?",
        [row.id, row.id],
      );
      await db.execute("DELETE FROM articles WHERE id = ?", [row.id]);
    }
  }

  const maxOrderRows = await db.select<{ max_order: number | null }[]>(
    "SELECT MAX(sort_order) AS max_order FROM articles WHERE regulation_id = ?",
    [regulationId],
  );
  startOrder = (maxOrderRows[0]?.max_order ?? 0) + 1;

  let inserted = 0;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item.article_number.trim() || !item.content.trim()) continue;
    await db.execute(
      `INSERT INTO articles (regulation_id, chapter, section, article_number, sort_order, content, explanation, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        regulationId,
        item.chapter?.trim() || null,
        item.section?.trim() || null,
        item.article_number.trim(),
        startOrder + inserted,
        item.content.trim(),
        item.explanation?.trim() || null,
        item.status ?? "Berlaku",
      ],
    );
    inserted += 1;
  }

  return { inserted, deleted, keptProtected };
}

// ---------- Sinkronisasi peraturan dari portal online ----------

export interface OnlineRegulationImportInput {
  type: string;
  number: string;
  year: number;
  title: string;
  about?: string | null;
  enacted_date?: string | null;
  ln_info?: string | null;
  tln_info?: string | null;
  status: RegulationStatus;
  pdf_url?: string | null;
  source_provider: string;
  source_url: string;
}

export interface OnlineRelationImportInput {
  relation_type: string;
  notes: string | null;
  target_type?: string | null;
  target_number?: string | null;
  target_year?: number | null;
  target_source_url?: string | null;
}

/**
 * Deteksi apakah peraturan online sudah ada di database lokal
 * berdasarkan `source_url` atau kombinasi `(type, number, year)`.
 */
export async function findExistingRegulationMatch(input: {
  source_url?: string | null;
  type: string;
  number: string;
  year: number | null;
}): Promise<Regulation | null> {
  const db = await getDb();
  if (!db) return null;

  if (input.source_url?.trim()) {
    const byUrl = await db.select<Regulation[]>(
      "SELECT * FROM regulations WHERE source_url = ? LIMIT 1",
      [input.source_url.trim()],
    );
    if (byUrl[0]) return byUrl[0];
  }

  if (input.number.trim() && input.year) {
    const byIdentity = await db.select<Regulation[]>(
      `SELECT * FROM regulations
       WHERE lower(type) = lower(?) AND trim(number) = trim(?) AND year = ?
       LIMIT 1`,
      [input.type.trim(), input.number.trim(), input.year],
    );
    if (byIdentity[0]) return byIdentity[0];
  }

  return null;
}

/** Simpan peraturan baru dari hasil fetch online (beserta metadata sumber). */
export async function insertOnlineRegulation(
  input: OnlineRegulationImportInput,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const result = await db.execute(
    `INSERT INTO regulations (
       type, number, year, title, about, enacted_date, ln_info, tln_info,
       status, pdf_url, source_provider, source_url, last_checked_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
    [
      input.type.trim() || "UU",
      input.number.trim(),
      input.year,
      input.title.trim(),
      input.about?.trim() || null,
      input.enacted_date?.trim() || null,
      input.ln_info?.trim() || null,
      input.tln_info?.trim() || null,
      input.status,
      input.pdf_url?.trim() || null,
      input.source_provider,
      input.source_url,
    ],
  );
  return result.lastInsertId ?? 0;
}

/** Perbarui metadata, status, tautan PDF, dan source_url dari hasil cek online. */
export async function updateRegulationFromOnline(
  regulationId: number,
  input: Partial<OnlineRegulationImportInput> & { status: RegulationStatus },
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `UPDATE regulations
     SET title = COALESCE(?, title),
         about = COALESCE(?, about),
         enacted_date = COALESCE(?, enacted_date),
         ln_info = COALESCE(?, ln_info),
         tln_info = COALESCE(?, tln_info),
         status = ?,
         pdf_url = COALESCE(?, pdf_url),
         source_provider = COALESCE(?, source_provider),
         source_url = COALESCE(?, source_url),
         last_checked_at = datetime('now'),
         updated_at = datetime('now')
     WHERE id = ?`,
    [
      input.title?.trim() || null,
      input.about?.trim() || null,
      input.enacted_date?.trim() || null,
      input.ln_info?.trim() || null,
      input.tln_info?.trim() || null,
      input.status,
      input.pdf_url?.trim() || null,
      input.source_provider || null,
      input.source_url || null,
      regulationId,
    ],
  );
}

/**
 * Tautkan relasi hasil fetch online secara otomatis HANYA ke peraturan
 * yang sudah ada di database lokal (tanpa duplikat).
 */
export async function linkOnlineRelationsToLocal(
  sourceRegulationId: number,
  relations: OnlineRelationImportInput[],
): Promise<number> {
  const db = await getDb();
  if (!db) return 0;

  let linked = 0;
  for (const rel of relations) {
    if (!rel.target_number || !rel.target_year || !rel.target_type) {
      if (!rel.target_source_url) continue;
    }
    const target = await findExistingRegulationMatch({
      source_url: rel.target_source_url,
      type: rel.target_type ?? "UU",
      number: rel.target_number ?? "",
      year: rel.target_year ?? null,
    });
    if (!target || target.id === sourceRegulationId) continue;

    const existing = await db.select<{ count: number }[]>(
      `SELECT COUNT(*) AS count FROM regulation_relations
       WHERE source_regulation_id = ? AND target_regulation_id = ? AND relation_type = ?`,
      [sourceRegulationId, target.id, rel.relation_type],
    );
    if ((existing[0]?.count ?? 0) > 0) continue;

    await db.execute(
      `INSERT INTO regulation_relations (source_regulation_id, target_regulation_id, relation_type, notes)
       VALUES (?, ?, ?, ?)`,
      [sourceRegulationId, target.id, rel.relation_type, rel.notes],
    );
    linked += 1;
  }
  return linked;
}

// ---------- Relasi lengkap untuk Pohon Peraturan Pelaksana ----------

export interface RegulationRelationFull extends RegulationRelation {
  source_title?: string;
  target_title?: string;
}

/** Semua relasi antárperaturan (kedua arah) untuk membangun pohon pelaksana. */
export async function listAllRegulationRelations(): Promise<
  RegulationRelationFull[]
> {
  const db = await getDb();
  if (!db) return [];
  return db.select<RegulationRelationFull[]>(
    `SELECT rr.*,
            s.title AS source_title,
            t.title AS target_title
     FROM regulation_relations rr
     JOIN regulations s ON s.id = rr.source_regulation_id
     JOIN regulations t ON t.id = rr.target_regulation_id
     ORDER BY rr.id ASC`,
  );
}

// ---------- Bank Putusan & Yurisprudensi ----------

export interface DecisionLinkInput {
  regulation_id: number;
  article_id?: number | null;
  notes?: string | null;
}

export interface DecisionInput {
  case_number: string;
  court: string;
  year?: number | null;
  decision_date?: string | null;
  parties?: string | null;
  title: string;
  short_facts?: string | null;
  ratio_decidendi?: string | null;
  ruling?: string | null;
  pdf_url?: string | null;
  local_pdf_path?: string | null;
  tags?: string | null;
  links?: DecisionLinkInput[];
}

export async function searchDecisionsFts(
  rawQuery: string,
  limit = 30,
): Promise<Decision[]> {
  const db = await getDb();
  if (!db) return [];
  const query = sanitizeFtsQuery(rawQuery);
  if (!query) return listDecisions();
  try {
    return await db.select<Decision[]>(
      `SELECT d.*
       FROM decisions_fts
       JOIN decisions d ON d.id = decisions_fts.rowid
       WHERE decisions_fts MATCH ?
       ORDER BY rank
       LIMIT ?`,
      [query, limit],
    );
  } catch (error) {
    console.warn("Pencarian decisions_fts gagal:", error);
    return [];
  }
}

export async function listDecisions(): Promise<Decision[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select<Decision[]>(
    `SELECT * FROM decisions
     ORDER BY COALESCE(year, 0) DESC, COALESCE(decision_date, '') DESC, id DESC`,
  );
}

export async function getDecision(id: number): Promise<Decision | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select<Decision[]>(
    "SELECT * FROM decisions WHERE id = ? LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

/** Daftar tautan putusan → peraturan/pasal (opsional difilter per putusan). */
export async function listDecisionLinks(
  decisionId?: number,
): Promise<DecisionArticleLink[]> {
  const db = await getDb();
  if (!db) return [];
  const baseSql = `SELECT l.*,
                          r.title AS regulation_title,
                          r.type AS regulation_type,
                          r.number AS regulation_number,
                          r.year AS regulation_year,
                          a.article_number AS article_number
                   FROM decision_article_links l
                   JOIN regulations r ON r.id = l.regulation_id
                   LEFT JOIN articles a ON a.id = l.article_id`;
  if (decisionId !== undefined) {
    return db.select<DecisionArticleLink[]>(
      `${baseSql} WHERE l.decision_id = ? ORDER BY l.id ASC`,
      [decisionId],
    );
  }
  return db.select<DecisionArticleLink[]>(`${baseSql} ORDER BY l.id ASC`);
}

/** Putusan yang tertaut ke peraturan tertentu (beserta tautan pasalnya). */
export async function getDecisionsForRegulation(
  regulationId: number,
): Promise<DecisionWithLinks[]> {
  const db = await getDb();
  if (!db) return [];
  try {
    const decisions = await db.select<Decision[]>(
      `SELECT DISTINCT d.*
       FROM decisions d
       JOIN decision_article_links l ON l.decision_id = d.id
       WHERE l.regulation_id = ?
       ORDER BY COALESCE(d.year, 0) DESC, COALESCE(d.decision_date, '') DESC, d.id DESC`,
      [regulationId],
    );
    if (decisions.length === 0) return [];
    const allLinks = await listDecisionLinks();
    const linksByDecision = new Map<number, DecisionArticleLink[]>();
    for (const link of allLinks) {
      if (link.regulation_id !== regulationId) continue;
      const list = linksByDecision.get(link.decision_id) ?? [];
      list.push(link);
      linksByDecision.set(link.decision_id, list);
    }
    return decisions.map((decision) => ({
      ...decision,
      links: linksByDecision.get(decision.id) ?? [],
    }));
  } catch (error) {
    console.warn("Gagal memuat putusan terkait peraturan:", error);
    return [];
  }
}

async function replaceDecisionLinksInternal(
  db: Database,
  decisionId: number,
  links: DecisionLinkInput[],
): Promise<void> {
  await db.execute(
    "DELETE FROM decision_article_links WHERE decision_id = ?",
    [decisionId],
  );
  for (const link of links) {
    if (!link.regulation_id) continue;
    await db.execute(
      `INSERT INTO decision_article_links (decision_id, regulation_id, article_id, notes)
       VALUES (?, ?, ?, ?)`,
      [
        decisionId,
        link.regulation_id,
        link.article_id ?? null,
        link.notes?.trim() || null,
      ],
    );
  }
}

export async function createDecision(
  input: DecisionInput,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  const result = await db.execute(
    `INSERT INTO decisions (
       case_number, court, year, decision_date, parties, title, short_facts,
       ratio_decidendi, ruling, pdf_url, local_pdf_path, tags
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.case_number.trim(),
      input.court.trim() || "MK",
      input.year ?? null,
      input.decision_date?.trim() || null,
      input.parties?.trim() || null,
      input.title.trim(),
      input.short_facts?.trim() || null,
      input.ratio_decidendi?.trim() || null,
      input.ruling?.trim() || null,
      input.pdf_url?.trim() || null,
      input.local_pdf_path?.trim() || null,
      input.tags?.trim() || null,
    ],
  );
  const decisionId = result.lastInsertId ?? 0;
  if (decisionId && input.links?.length) {
    await replaceDecisionLinksInternal(db, decisionId, input.links);
  }
  return decisionId;
}

export async function updateDecision(
  id: number,
  input: DecisionInput,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute(
    `UPDATE decisions
     SET case_number = ?, court = ?, year = ?, decision_date = ?, parties = ?,
         title = ?, short_facts = ?, ratio_decidendi = ?, ruling = ?,
         pdf_url = ?, local_pdf_path = ?, tags = ?, updated_at = datetime('now')
     WHERE id = ?`,
    [
      input.case_number.trim(),
      input.court.trim() || "MK",
      input.year ?? null,
      input.decision_date?.trim() || null,
      input.parties?.trim() || null,
      input.title.trim(),
      input.short_facts?.trim() || null,
      input.ratio_decidendi?.trim() || null,
      input.ruling?.trim() || null,
      input.pdf_url?.trim() || null,
      input.local_pdf_path?.trim() || null,
      input.tags?.trim() || null,
      id,
    ],
  );
  if (input.links) {
    await replaceDecisionLinksInternal(db, id, input.links);
  }
}

export async function replaceDecisionLinks(
  decisionId: number,
  links: DecisionLinkInput[],
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await replaceDecisionLinksInternal(db, decisionId, links);
}

/**
 * Hapus putusan beserta tautannya secara eksplisit — bebas orphan rows
 * meskipun PRAGMA foreign_keys OFF pada koneksi pool.
 */
export async function deleteDecisionSafe(id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database tidak tersedia di luar konteks Tauri.");
  await db.execute("PRAGMA foreign_keys = ON;");
  await db.execute(
    "DELETE FROM decision_article_links WHERE decision_id = ?",
    [id],
  );
  await db.execute("DELETE FROM decisions WHERE id = ?", [id]);
}
