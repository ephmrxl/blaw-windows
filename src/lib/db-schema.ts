// Skema database Blaw! — modul murni (tanpa dependensi Tauri) agar bisa
// diverifikasi/diunit-coba secara terpisah, mis. scripts/validate-db-sql.ts.

export interface SeedStatement {
  sql: string;
  params: (string | number | null)[];
}

// ---------- Migrasi (idempoten) ----------

export const MIGRATION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS regulations (
     id INTEGER PRIMARY KEY,
     type TEXT NOT NULL,
     number TEXT NOT NULL,
     year INTEGER NOT NULL,
     title TEXT NOT NULL,
     about TEXT,
     enacted_date TEXT,
     ln_info TEXT,
     tln_info TEXT,
     status TEXT NOT NULL DEFAULT 'Berlaku',
     pdf_url TEXT,
     local_pdf_path TEXT,
     pdf_size_bytes INTEGER,
     is_pdf_downloaded INTEGER NOT NULL DEFAULT 0,
     source_provider TEXT,
     source_url TEXT,
     last_checked_at TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS articles (
     id INTEGER PRIMARY KEY,
     regulation_id INTEGER NOT NULL REFERENCES regulations(id) ON DELETE CASCADE,
     chapter TEXT,
     section TEXT,
     article_number TEXT NOT NULL,
     sort_order INTEGER NOT NULL DEFAULT 0,
     content TEXT NOT NULL,
     explanation TEXT,
     status TEXT NOT NULL DEFAULT 'Berlaku'
   )`,
  `CREATE TABLE IF NOT EXISTS regulation_relations (
     id INTEGER PRIMARY KEY,
     source_regulation_id INTEGER NOT NULL REFERENCES regulations(id) ON DELETE CASCADE,
     target_regulation_id INTEGER NOT NULL REFERENCES regulations(id) ON DELETE CASCADE,
     relation_type TEXT NOT NULL,
     notes TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS article_amendments (
     id INTEGER PRIMARY KEY,
     old_article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
     new_article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
     amending_regulation_id INTEGER NOT NULL REFERENCES regulations(id) ON DELETE CASCADE,
     change_type TEXT NOT NULL,
     summary TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS course_folders (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     semester TEXT,
     color TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS folder_items (
     id INTEGER PRIMARY KEY,
     folder_id INTEGER NOT NULL REFERENCES course_folders(id) ON DELETE CASCADE,
     item_type TEXT NOT NULL,
     ref_id INTEGER NOT NULL,
     added_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS annotations (
     id INTEGER PRIMARY KEY,
     article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
     quote TEXT,
     note TEXT,
     color TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS glossary (
     id INTEGER PRIMARY KEY,
     term TEXT NOT NULL,
     language TEXT NOT NULL,
     definition TEXT NOT NULL,
     category TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS decisions (
     id INTEGER PRIMARY KEY,
     case_number TEXT NOT NULL,
     court TEXT NOT NULL DEFAULT 'MK',
     year INTEGER,
     decision_date TEXT,
     parties TEXT,
     title TEXT NOT NULL,
     short_facts TEXT,
     ratio_decidendi TEXT,
     ruling TEXT,
     pdf_url TEXT,
     local_pdf_path TEXT,
     tags TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE TABLE IF NOT EXISTS decision_article_links (
     id INTEGER PRIMARY KEY,
     decision_id INTEGER NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
     regulation_id INTEGER NOT NULL REFERENCES regulations(id) ON DELETE CASCADE,
     article_id INTEGER REFERENCES articles(id) ON DELETE CASCADE,
     notes TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_articles_regulation ON articles(regulation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_regulation_relations_source ON regulation_relations(source_regulation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_regulation_relations_target ON regulation_relations(target_regulation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_article_amendments_old ON article_amendments(old_article_id)`,
  `CREATE INDEX IF NOT EXISTS idx_folder_items_folder ON folder_items(folder_id)`,
  `CREATE INDEX IF NOT EXISTS idx_annotations_article ON annotations(article_id)`,
  `CREATE INDEX IF NOT EXISTS idx_decisions_court ON decisions(court)`,
  `CREATE INDEX IF NOT EXISTS idx_decisions_year ON decisions(year)`,
  `CREATE INDEX IF NOT EXISTS idx_decision_links_decision ON decision_article_links(decision_id)`,
  `CREATE INDEX IF NOT EXISTS idx_decision_links_regulation ON decision_article_links(regulation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_decision_links_article ON decision_article_links(article_id)`,
  // --- Tabel virtual FTS5 (unicode61 + remove_diacritics 2) ---
  `CREATE VIRTUAL TABLE IF NOT EXISTS articles_fts USING fts5(
     article_number, content, explanation,
     content='articles', content_rowid='id',
     tokenize='unicode61 remove_diacritics 2'
   )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS regulations_fts USING fts5(
     title, about, number, year,
     content='regulations', content_rowid='id',
     tokenize='unicode61 remove_diacritics 2'
   )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS glossary_fts USING fts5(
     term, definition,
     content='glossary', content_rowid='id',
     tokenize='unicode61 remove_diacritics 2'
   )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS decisions_fts USING fts5(
     case_number, title, parties, short_facts, ratio_decidendi, ruling, tags,
     content='decisions', content_rowid='id',
     tokenize='unicode61 remove_diacritics 2'
   )`,
  // --- Trigger sinkronisasi articles_fts ---
  `CREATE TRIGGER IF NOT EXISTS articles_ai AFTER INSERT ON articles BEGIN
     INSERT INTO articles_fts(rowid, article_number, content, explanation)
     VALUES (new.id, new.article_number, new.content, new.explanation);
   END`,
  `CREATE TRIGGER IF NOT EXISTS articles_ad AFTER DELETE ON articles BEGIN
     INSERT INTO articles_fts(articles_fts, rowid, article_number, content, explanation)
     VALUES ('delete', old.id, old.article_number, old.content, old.explanation);
   END`,
  `CREATE TRIGGER IF NOT EXISTS articles_au AFTER UPDATE ON articles BEGIN
     INSERT INTO articles_fts(articles_fts, rowid, article_number, content, explanation)
     VALUES ('delete', old.id, old.article_number, old.content, old.explanation);
     INSERT INTO articles_fts(rowid, article_number, content, explanation)
     VALUES (new.id, new.article_number, new.content, new.explanation);
   END`,
  // --- Trigger sinkronisasi regulations_fts ---
  `CREATE TRIGGER IF NOT EXISTS regulations_ai AFTER INSERT ON regulations BEGIN
     INSERT INTO regulations_fts(rowid, title, about, number, year)
     VALUES (new.id, new.title, new.about, new.number, new.year);
   END`,
  `CREATE TRIGGER IF NOT EXISTS regulations_ad AFTER DELETE ON regulations BEGIN
     INSERT INTO regulations_fts(regulations_fts, rowid, title, about, number, year)
     VALUES ('delete', old.id, old.title, old.about, old.number, old.year);
   END`,
  `CREATE TRIGGER IF NOT EXISTS regulations_au AFTER UPDATE ON regulations BEGIN
     INSERT INTO regulations_fts(regulations_fts, rowid, title, about, number, year)
     VALUES ('delete', old.id, old.title, old.about, old.number, old.year);
     INSERT INTO regulations_fts(rowid, title, about, number, year)
     VALUES (new.id, new.title, new.about, new.number, new.year);
   END`,
  // --- Trigger sinkronisasi glossary_fts ---
  `CREATE TRIGGER IF NOT EXISTS glossary_ai AFTER INSERT ON glossary BEGIN
     INSERT INTO glossary_fts(rowid, term, definition)
     VALUES (new.id, new.term, new.definition);
   END`,
  `CREATE TRIGGER IF NOT EXISTS glossary_ad AFTER DELETE ON glossary BEGIN
     INSERT INTO glossary_fts(glossary_fts, rowid, term, definition)
     VALUES ('delete', old.id, old.term, old.definition);
   END`,
  `CREATE TRIGGER IF NOT EXISTS glossary_au AFTER UPDATE ON glossary BEGIN
     INSERT INTO glossary_fts(glossary_fts, rowid, term, definition)
     VALUES ('delete', old.id, old.term, old.definition);
     INSERT INTO glossary_fts(rowid, term, definition)
     VALUES (new.id, new.term, new.definition);
   END`,
  // --- Trigger sinkronisasi decisions_fts ---
  `CREATE TRIGGER IF NOT EXISTS decisions_ai AFTER INSERT ON decisions BEGIN
     INSERT INTO decisions_fts(rowid, case_number, title, parties, short_facts, ratio_decidendi, ruling, tags)
     VALUES (new.id, new.case_number, new.title, new.parties, new.short_facts, new.ratio_decidendi, new.ruling, new.tags);
   END`,
  `CREATE TRIGGER IF NOT EXISTS decisions_ad AFTER DELETE ON decisions BEGIN
     INSERT INTO decisions_fts(decisions_fts, rowid, case_number, title, parties, short_facts, ratio_decidendi, ruling, tags)
     VALUES ('delete', old.id, old.case_number, old.title, old.parties, old.short_facts, old.ratio_decidendi, old.ruling, old.tags);
   END`,
  `CREATE TRIGGER IF NOT EXISTS decisions_au AFTER UPDATE ON decisions BEGIN
     INSERT INTO decisions_fts(decisions_fts, rowid, case_number, title, parties, short_facts, ratio_decidendi, ruling, tags)
     VALUES ('delete', old.id, old.case_number, old.title, old.parties, old.short_facts, old.ratio_decidendi, old.ruling, old.tags);
     INSERT INTO decisions_fts(rowid, case_number, title, parties, short_facts, ratio_decidendi, ruling, tags)
     VALUES (new.id, new.case_number, new.title, new.parties, new.short_facts, new.ratio_decidendi, new.ruling, new.tags);
   END`,
];

// ---------- Seed deterministik ----------

// (id, type, number, year, title, about, enacted_date, ln_info, status)
const SEED_REGULATIONS: [
  number,
  string,
  string,
  number,
  string,
  string | null,
  string | null,
  string | null,
  string,
][] = [
  [
    1,
    "UU",
    "11",
    2008,
    "Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik",
    "Menetapkan ketentuan hukum mengenai informasi dan transaksi elektronik.",
    "2008-03-28",
    "Lembaran Negara RI Tahun 2008",
    "Diubah Sebagian",
  ],
  [
    2,
    "UU",
    "1",
    2024,
    "Undang-Undang Nomor 1 Tahun 2024 tentang Perubahan Kedua atas Undang-Undang Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik",
    "Perubahan atas UU ITE untuk penyesuaian perkembangan teknologi dan perlindungan pengguna.",
    "2024-01-10",
    "Lembaran Negara RI Tahun 2024",
    "Berlaku",
  ],
  [
    3,
    "UU",
    "27",
    2022,
    "Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi",
    "Menyelenggarakan pelindungan data pribadi agar hak konstitusional warga negara terpenuhi.",
    "2022-10-17",
    "Lembaran Negara RI Tahun 2022",
    "Berlaku",
  ],
  [
    4,
    "UU",
    "9",
    1976,
    "Undang-Undang Nomor 9 Tahun 1976 tentang Pemberantasan Tindak Pidana Penyalahgunaan dan Peredaran Gelap Narkotika",
    "Ketentuan pidana pemberantasan penyalahgunaan narkotika (telah dicabut).",
    "1976-11-16",
    "Lembaran Negara RI Tahun 1976",
    "Dicabut",
  ],
  [
    5,
    "UU",
    "35",
    2009,
    "Undang-Undang Nomor 35 Tahun 2009 tentang Narkotika",
    "Menetapkan kebijakan baru pemberantasan penyalahgunaan dan peredaran gelap narkotika.",
    "2009-10-09",
    "Lembaran Negara RI Tahun 2009",
    "Berlaku",
  ],
];

// (id, regulation_id, article_number, sort_order, content, explanation, status)
const SEED_ARTICLES: [
  number,
  number,
  string,
  number,
  string,
  string | null,
  string,
][] = [
  [
    1,
    1,
    "Pasal 27",
    1,
    "Setiap orang dengan sengaja dan tanpa hak mendistribusikan dan/atau mentransmisikan dan/atau membuat dapat diaksesnya Informasi Elektronik dan/atau Dokumen Elektronik yang memiliki muatan penghinaan dan/atau pencemaran nama baik.",
    null,
    "Diubah",
  ],
  [
    2,
    1,
    "Pasal 28",
    2,
    "Setiap orang dengan sengaja dan tanpa hak menyebarkan informasi yang ditujukan untuk menimbulkan rasa kebencian atau permusuhan individual dan/atau kelompok masyarakat tertentu berdasarkan suku, agama, ras, dan antargolongan (SARA).",
    null,
    "Diubah",
  ],
  [
    3,
    1,
    "Pasal 30",
    3,
    "Setiap orang dengan sengaja melanggar dan tanpa hak meretas sistem elektronik atau jaringan milik orang lain.",
    "Ketentuan larangan peretasan sistem elektronik. Pasal ini terdampak putusan pengujian materiil di Mahkamah Konstitusi (data contoh seed).",
    "Terdampak Putusan MK",
  ],
  [
    4,
    2,
    "Pasal 27",
    1,
    "Setiap orang dengan sengaja dan tanpa hak mendistribusikan dan/atau mentransmisikan dan/atau membuat dapat diaksesnya Informasi Elektronik dan/atau Dokumen Elektronik yang memiliki muatan penghinaan terhadap nama baik orang lain.",
    null,
    "Berlaku",
  ],
  [
    5,
    2,
    "Pasal 28",
    2,
    "Setiap orang dengan sengaja dan tanpa hak menyebarkan informasi yang ditujukan untuk menimbulkan rasa kebencian atau permusuhan individual dan/atau kelompok masyarakat tertentu berdasarkan suku, agama, ras, dan antargolongan (SARA), serta identitas, kebangsaan, dan kesetiaan kepada Negara Kesatuan Republik Indonesia.",
    null,
    "Berlaku",
  ],
  [
    6,
    3,
    "Pasal 4",
    1,
    "Pelindungan data pribadi merupakan bagian dari hak konstitusional warga negara yang perlu dijamin dalam sistem demokrasi konstitusional.",
    null,
    "Berlaku",
  ],
  [
    7,
    4,
    "Pasal 2",
    1,
    "Tindak pidana penyalahgunaan dan peredaran gelap narkotika dipidana sesuai ketentuan pidana yang berlaku dalam undang-undang ini.",
    null,
    "Dicabut",
  ],
  [
    8,
    5,
    "Pasal 112",
    1,
    "Setiap orang dengan tanpa hak atau melawan hukum memiliki, menyimpan, menguasai, atau menyediakan Narkotika Kelas I dalam bentuk tanaman, bahan, atau cairan yang mengandung Narkotika Kelas I.",
    null,
    "Berlaku",
  ],
];

// (id, source_regulation_id, target_regulation_id, relation_type, notes)
const SEED_RELATIONS: [number, number, number, string, string][] = [
  [
    1,
    1,
    2,
    "diubah_oleh",
    "UU Nomor 1 Tahun 2024 mengubah sebagian UU Nomor 11 Tahun 2008.",
  ],
  [
    2,
    4,
    5,
    "dicabut_oleh",
    "UU Nomor 35 Tahun 2009 mencabut UU Nomor 9 Tahun 1976.",
  ],
];

// (id, old_article_id, new_article_id, amending_regulation_id, change_type, summary)
const SEED_AMENDMENTS: [number, number, number, number, string, string][] = [
  [
    1,
    1,
    4,
    2,
    "diubah",
    "Rumusan muatan penghinaan/pencemaran nama baik diperjelas menjadi penghinaan terhadap nama baik orang lain.",
  ],
  [
    2,
    2,
    5,
    2,
    "diubah",
    "Rumusan ujaran kebencian diperluas hingga identitas, kebangsaan, dan kesetiaan kepada NKRI.",
  ],
];

// (id, term, language, definition, category)
const SEED_GLOSSARY: [number, string, string, string, string][] = [
  [
    1,
    "Onrechtmatige daad",
    "Belanda",
    "Perbuatan melawan hukum yang menimbulkan kerugian bagi pihak lain sehingga mewajibkan pelaku mengganti kerugian.",
    "Hukum Perdata",
  ],
  [
    2,
    "Posita",
    "Belanda",
    "Dalih atau alasan yang menjadi dasar pertimbangan hakim dalam memutus suatu perkara.",
    "Putusan Hakim",
  ],
  [
    3,
    "Dictum",
    "Belanda",
    "Putusan atau penetapan hakim terhadap apa yang diputus dalam suatu perkara.",
    "Putusan Hakim",
  ],
  [
    4,
    "Inkracht",
    "Belanda",
    "Kekuatan hukum; \"inkracht van gewijsde\" berarti putusan telah berkekuatan hukum tetap.",
    "Proses Peradilan",
  ],
  [
    5,
    "Rechtsvinding",
    "Belanda",
    "Penemuan hukum; upaya hakim menggali dan menemukan nilai hukum yang hidup dalam masyarakat.",
    "Teori Hukum",
  ],
  [
    6,
    "Rechtsstaat",
    "Belanda",
    "Negara hukum, yaitu negara yang penyelenggaraan pemerintahannya didasarkan pada hukum.",
    "Teori Negara",
  ],
  [
    7,
    "Staatsblad",
    "Belanda",
    "Lembaran Negara; wahana pengundangan peraturan perundang-undangan agar dapat diketahui umum.",
    "Perundang-undangan",
  ],
  [
    8,
    "Fictie legal",
    "Belanda",
    "Anggapan hukum; penetapan bahwa sesuatu dianggap benar meskipun fakta sebenarnya belum jelas.",
    "Teori Hukum",
  ],
  [
    9,
    "Lex specialis derogat legi generali",
    "Latin",
    "Aturan yang khusus mengesampingkan aturan yang umum.",
    "Asas",
  ],
  [
    10,
    "Lex posterior derogat legi priori",
    "Latin",
    "Aturan kemudian mengesampingkan aturan yang dibuat sebelumnya.",
    "Asas",
  ],
  [
    11,
    "In dubio pro reo",
    "Latin",
    "Apabila terdapat keraguan, maka putusan harus menguntungkan terdakwa.",
    "Asas",
  ],
  [
    12,
    "Pacta sunt servanda",
    "Latin",
    "Perjanjian harus dipatuhi sebagai hukum bagi pihak yang membuatnya.",
    "Asas",
  ],
  [
    13,
    "Ultra vires",
    "Latin",
    "Tindakan yang melampaui batas kewenangan yang diberikan oleh hukum.",
    "Asas",
  ],
  [
    14,
    "Nulla poena sine lege",
    "Latin",
    "Tiada pidana tanpa peraturan pidana yang mendahuluinya; asas legalitas.",
    "Asas",
  ],
];

// ---------- Seed Bank Putusan & Yurisprudensi ----------

// (id, case_number, court, year, decision_date, parties, title, short_facts, ratio_decidendi, ruling, pdf_url, local_pdf_path, tags)
const SEED_DECISIONS: [
  number,
  string,
  string,
  number,
  string,
  string,
  string,
  string,
  string,
  string,
  null,
  null,
  string,
][] = [
  [
    1,
    "20/PUU-XIV/2016",
    "MK",
    2016,
    "2016-09-15",
    "Pemohon: Aliansi Jurnalis Independen (AJI) dkk.",
    "Pengujian Undang-Undang Informasi dan Transaksi Elektronik terhadap UUD NRI Tahun 1945",
    "Para Pemohon menguji frasa \"Informasi Elektronik dan/atau Dokumen Elektronik\" dalam Pasal 5, Pasal 26A, Pasal 31, dan Pasal 44 UU ITE karena dinilai multitafsir dan berpotensi mengkriminalisasi kegiatan jurnalistik.",
    "Mahkamah menegaskan bahwa frasa \"Informasi Elektronik dan/atau Dokumen Elektronik\" harus dimaknai terbatas, yaitu dalam rangka penegakan hukum atas permintaan kepolisian, kejaksaan, dan/atau institusi penegak hukum lainnya yang ditetapkan berdasarkan undang-undang. Penafsiran ini dimaksudkan agar alat bukti elektronik tidak disalahgunakan dan tetap menghormati kebebasan pers.",
    "Mengabulkan permohonan Para Pemohon untuk sebagian; menyatakan frasa \"Informasi Elektronik dan/atau Dokumen Elektronik\" dalam Pasal 5 ayat (1), ayat (2), dan Pasal 44 huruf b UU ITE bertentangan dengan UUD NRI Tahun 1945 dan tidak mempunyai kekuatan hukum mengikat sepanjang tidak dimaknai sebagaimana dimaksud dalam pertimbangan Mahkamah.",
    null,
    null,
    "UU ITE, Uji Materi, Alat Bukti Elektronik",
  ],
  [
    2,
    "1817 K/Pid.Sus/2019",
    "MA",
    2019,
    "2020-03-12",
    "Pemohon Kasasi: Terdakwa / Jaksa Penuntut Umum",
    "Tindak Pidana Narkotika — Penerapan Pasal 112 Undang-Undang Nomor 35 Tahun 2009",
    "Terdakwa ditangkap dan ditemukan memiliki narkotika Golongan I jenis sabu-sabu; Pengadilan Negeri menjatuhkan pidana penjara, lalu diajukan kasasi.",
    "Mahkamah Agung berpendapat bahwa unsur \"memiliki, menyimpan, menguasai, atau menyediakan Narkotika Golongan I\" telah terpenuhi secara sah dan meyakinkan. Terdakwa tidak dapat membuktikan bahwa barang bukti tersebut diperoleh secara sah atau untuk kepentingan pengobatan.",
    "Menolak permohonan kasasi Terdakwa; menguatkan putusan Pengadilan Negeri yang menyatakan Terdakwa terbukti bersalah melakukan tindak pidana memiliki, menyimpan, menguasai, atau menyediakan Narkotika Golongan I dan menjatuhkan pidana penjara serta denda yang telah ditentukan.",
    null,
    null,
    "Narkotika, Pasal 112, Kasasi",
  ],
];

// (id, decision_id, regulation_id, article_id, notes)
const SEED_DECISION_LINKS: [number, number, number, number | null, string][] = [
  [
    1,
    1,
    1,
    3,
    "Contoh keterkaitan putusan uji materi dengan pasal UU ITE yang berstatus Terdampak Putusan MK.",
  ],
  [
    2,
    1,
    1,
    null,
    "Pengujian UU ITE secara umum terhadap UUD NRI Tahun 1945.",
  ],
  [
    3,
    2,
    5,
    8,
    "Contoh penerapan Pasal 112 UU Nomor 35 Tahun 2009 tentang Narkotika.",
  ],
];

export interface DecisionSeedOptions {
  /** Bila diberikan, tautan hanya dibuat untuk peraturan yang tersedia. */
  availableRegulationIds?: number[];
  /** Bila diberikan, tautan pasal hanya dibuat untuk pasal yang tersedia. */
  availableArticleIds?: number[];
}

/** Perintah seed deterministik untuk Bank Putusan + tautannya ke pasal/peraturan. */
export function buildDecisionSeedStatements(
  options: DecisionSeedOptions = {},
): SeedStatement[] {
  const statements: SeedStatement[] = [];
  const regSet = options.availableRegulationIds
    ? new Set(options.availableRegulationIds)
    : null;
  const artSet = options.availableArticleIds
    ? new Set(options.availableArticleIds)
    : null;

  for (const decision of SEED_DECISIONS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO decisions (
         id, case_number, court, year, decision_date, parties, title,
         short_facts, ratio_decidendi, ruling, pdf_url, local_pdf_path, tags
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [...decision],
    });
  }
  for (const link of SEED_DECISION_LINKS) {
    const [id, decisionId, regulationId, articleId, notes] = link;
    if (regSet && !regSet.has(regulationId)) continue;
    if (artSet && articleId !== null && !artSet.has(articleId)) continue;
    statements.push({
      sql: `INSERT OR IGNORE INTO decision_article_links (
         id, decision_id, regulation_id, article_id, notes
       ) VALUES (?, ?, ?, ?, ?)`,
      params: [id, decisionId, regulationId, articleId, notes],
    });
  }
  return statements;
}

/**
 * Menyusun seluruh perintah INSERT seed secara deterministik (id eksplisit),
 * berurutan respecting foreign keys. Dipanggil hanya jika database kosong.
 */
export function buildSeedStatements(): SeedStatement[] {
  const statements: SeedStatement[] = [];

  for (const reg of SEED_REGULATIONS) {
    statements.push({
      sql: "INSERT INTO regulations (id, type, number, year, title, about, enacted_date, ln_info, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      params: [...reg],
    });
  }
  for (const article of SEED_ARTICLES) {
    statements.push({
      sql: "INSERT INTO articles (id, regulation_id, article_number, sort_order, content, explanation, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [...article],
    });
  }
  for (const relation of SEED_RELATIONS) {
    statements.push({
      sql: "INSERT INTO regulation_relations (id, source_regulation_id, target_regulation_id, relation_type, notes) VALUES (?, ?, ?, ?, ?)",
      params: [...relation],
    });
  }
  for (const amendment of SEED_AMENDMENTS) {
    statements.push({
      sql: "INSERT INTO article_amendments (id, old_article_id, new_article_id, amending_regulation_id, change_type, summary) VALUES (?, ?, ?, ?, ?, ?)",
      params: [...amendment],
    });
  }
  for (const term of SEED_GLOSSARY) {
    statements.push({
      sql: "INSERT INTO glossary (id, term, language, definition, category) VALUES (?, ?, ?, ?, ?)",
      params: [...term],
    });
  }
  statements.push({
    sql: "INSERT INTO course_folders (id, name, semester, color) VALUES (?, ?, ?, ?)",
    params: [1, "Hukum Pidana Khusus", "Semester 3", "#2563EB"],
  });
  statements.push({
    sql: "INSERT INTO folder_items (id, folder_id, item_type, ref_id) VALUES (?, ?, ?, ?)",
    params: [1, 1, "regulation", 1],
  });
  statements.push({
    sql: "INSERT INTO folder_items (id, folder_id, item_type, ref_id) VALUES (?, ?, ?, ?)",
    params: [2, 1, "regulation", 5],
  });
  statements.push(...buildDecisionSeedStatements());

  return statements;
}

/**
 * Migrasi kolom tambahan yang aman untuk database `blaw.db` lama (Sesi 2–6):
 * hanya mengembalikan perintah `ALTER TABLE` untuk kolom yang belum ada.
 */
export function buildMissingRegulationColumnMigrations(
  existingColumnNames: string[],
): string[] {
  const existing = new Set(existingColumnNames.map((name) => name.toLowerCase()));
  const additions: { column: string; sql: string }[] = [
    {
      column: "source_provider",
      sql: "ALTER TABLE regulations ADD COLUMN source_provider TEXT",
    },
    {
      column: "source_url",
      sql: "ALTER TABLE regulations ADD COLUMN source_url TEXT",
    },
    {
      column: "last_checked_at",
      sql: "ALTER TABLE regulations ADD COLUMN last_checked_at TEXT",
    },
  ];
  return additions
    .filter((entry) => !existing.has(entry.column))
    .map((entry) => entry.sql);
}

// ---------- Sanitasi kueri FTS5 ----------

/**
 * Sanitasi kueri untuk sintaks FTS5: hanya menyisakan huruf/angka/spasi,
 * lalu setiap token menjadi frasa berkutip yang digabung AND. Dengan begini
 * karakter operator seperti `-`, `/`, `(`, `)`, `"`, `*`, `^`, `:` tidak
 * pernah mencapai parser FTS5 (kueri "11/2008" atau "pasal (27)" aman).
 */
export function sanitizeFtsQuery(raw: string): string | null {
  const cleaned = raw.replace(/[^\p{L}\p{N}\s]+/gu, " ").trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(/\s+/).filter(Boolean).slice(0, 12);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token}"`).join(" AND ");
}
