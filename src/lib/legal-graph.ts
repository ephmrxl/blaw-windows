// Helper murni untuk Timeline Perubahan & Pohon Relasi Peraturan Pelaksana.
// Tanpa dependensi Tauri/DOM sehingga diuji lewat scripts/test-relations.ts.
// Referensi: docs/rules/indo-legal-parser.md & docs/rules/sqlite-fts5.md

export interface TimelineRegulationLike {
  id: number;
  type: string;
  number: string;
  year: number;
  title?: string;
  status?: string | null;
  enacted_date?: string | null;
}

export interface TimelineRelationLike {
  id: number;
  source_regulation_id: number;
  target_regulation_id: number;
  relation_type: string;
  notes?: string | null;
  target_title?: string | null;
}

export interface TimelineAmendmentLike {
  id: number;
  old_article_number?: string;
  new_article_number?: string;
  amending_regulation_id: number;
  amending_regulation_title?: string;
  summary?: string | null;
}

export type TimelineNodeKind =
  | "enactment"
  | "relation"
  | "repeal"
  | "mk"
  | "amendment"
  | "status";

export interface TimelineNode {
  id: string;
  /** Tanggal ISO (YYYY-MM-DD) untuk pengurutan; null untuk node status kini. */
  date: string | null;
  dateLabel: string;
  kind: TimelineNodeKind;
  title: string;
  subtitle: string | null;
  description: string | null;
  relationType: string | null;
  targetRegulationId: number | null;
  amendmentId: number | null;
  status: string | null;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

/** Format tanggal ISO / tanggal Indonesia sederhana ke "12 Jan 2024". */
export function formatTanggal(iso: string | null | undefined): string {
  if (!iso) return "Tanggal tidak tercatat";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return iso.trim();
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return iso.trim();
  return `${day} ${MONTH_NAMES[month - 1]} ${match[1]}`;
}

function fallbackDateForRegulation(
  regulation: TimelineRegulationLike | undefined,
): string | null {
  if (!regulation) return null;
  if (regulation.enacted_date) return regulation.enacted_date;
  if (regulation.year) return `${regulation.year}-01-01`;
  return null;
}

function relationKind(type: string): TimelineNodeKind {
  const lower = type.toLowerCase();
  if (lower.includes("dicabut") || lower.includes("mencabut")) return "repeal";
  if (lower.includes("diuji_mk") || lower.includes("putusan_mk")) return "mk";
  return "relation";
}

const TIMELINE_RELATION_TYPES = new Set([
  "diubah_oleh",
  "mengubah_sebagian",
  "dicabut_oleh",
  "mencabut",
  "diuji_mk",
  "melaksanakan",
]);

const RELATION_KIND_LABEL: Record<string, string> = {
  diubah_oleh: "Diubah oleh",
  mengubah_sebagian: "Mengubah sebagian",
  dicabut_oleh: "Dicabut oleh",
  mencabut: "Mencabut",
  diuji_mk: "Diuji MK",
  melaksanakan: "Melaksanakan",
};

/**
 * Merangkai garis waktu kronologis: penetapan/pengundangan awal →
 * peraturan pengubah / putusan MK / pencabut (dari relations & amendments) →
 * status kini. Node dengan tanggal tidak diketahui diletakkan setelah yang
 * bertanggal (kecuali node status yang selalu paling akhir).
 */
export function buildChangeTimeline(
  regulation: TimelineRegulationLike,
  relations: TimelineRelationLike[],
  amendments: TimelineAmendmentLike[],
  allRegulations: TimelineRegulationLike[],
): TimelineNode[] {
  const regById = new Map(allRegulations.map((reg) => [reg.id, reg]));
  const nodes: TimelineNode[] = [];

  // 1) Titik penetapan/pengundangan awal.
  const enactmentDate = fallbackDateForRegulation(regulation);
  nodes.push({
    id: `enactment-${regulation.id}`,
    date: enactmentDate,
    dateLabel: formatTanggal(enactmentDate),
    kind: "enactment",
    title: "Penetapan & Pengundangan",
    subtitle: regulation.title ?? null,
    description: [
      `${regulation.type} Nomor ${regulation.number} Tahun ${regulation.year}`,
      regulation.enacted_date ? `Diundangkan ${formatTanggal(regulation.enacted_date)}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    relationType: null,
    targetRegulationId: null,
    amendmentId: null,
    status: null,
  });

  // 2) Relasi perubahan/pencabutan/pengujian MK.
  for (const relation of relations) {
    if (!TIMELINE_RELATION_TYPES.has(relation.relation_type)) continue;
    if (relation.relation_type === "melaksanakan") continue;
    const target = regById.get(relation.target_regulation_id);
    const date = fallbackDateForRegulation(target);
    const kind = relationKind(relation.relation_type);
    const label =
      RELATION_KIND_LABEL[relation.relation_type] ??
      relation.relation_type.replace(/_/g, " ");
    nodes.push({
      id: `relation-${relation.id}`,
      date,
      dateLabel: formatTanggal(date),
      kind,
      title: label,
      subtitle: relation.target_title ?? target?.title ?? null,
      description: relation.notes ?? null,
      relationType: relation.relation_type,
      targetRegulationId: relation.target_regulation_id,
      amendmentId: null,
      status: null,
    });
  }

  // 3) Pasal-pasal yang berubah (article_amendments).
  for (const amendment of amendments) {
    const amendingReg = regById.get(amendment.amending_regulation_id);
    const date = fallbackDateForRegulation(amendingReg);
    const oldNumber = amendment.old_article_number ?? "?";
    const newNumber = amendment.new_article_number ?? "?";
    nodes.push({
      id: `amendment-${amendment.id}`,
      date,
      dateLabel: formatTanggal(date),
      kind: "amendment",
      title: `Perubahan ${oldNumber}${newNumber !== oldNumber ? ` → ${newNumber}` : ""}`,
      subtitle: amendment.amending_regulation_title ?? amendingReg?.title ?? null,
      description: amendment.summary ?? null,
      relationType: null,
      targetRegulationId: amendment.amending_regulation_id,
      amendmentId: amendment.id,
      status: null,
    });
  }

  // 4) Status kini (selalu paling akhir).
  nodes.push({
    id: `status-${regulation.id}`,
    date: null,
    dateLabel: "Saat ini",
    kind: "status",
    title: "Status berlaku saat ini",
    subtitle: regulation.title ?? null,
    description: "Status mengikuti pencatatan terakhir di koleksi lokal (Blaw!).",
    relationType: null,
    targetRegulationId: null,
    amendmentId: null,
    status: regulation.status ?? "Berlaku",
  });

  // Urutkan: bertanggal naik → tanpa tanggal → status selalu terakhir.
  const sorted = [...nodes].sort((a, b) => {
    if (a.kind === "status" && b.kind === "status") return 0;
    if (a.kind === "status") return 1;
    if (b.kind === "status") return -1;
    if (a.date && b.date) {
      if (a.date === b.date) return a.id.localeCompare(b.id);
      return a.date.localeCompare(b.date);
    }
    if (a.date) return -1;
    if (b.date) return 1;
    return a.id.localeCompare(b.id);
  });

  return sorted;
}

// ---------- Pohon Peraturan Pelaksana (relasi melaksanakan) ----------

export interface TreeRegulationLike {
  id: number;
  type: string;
  number: string;
  year: number;
  title: string;
  status: string;
}

export interface TreeRelationLike {
  id: number;
  source_regulation_id: number;
  target_regulation_id: number;
  relation_type: string;
  notes?: string | null;
}

export interface RelationTreeNode {
  regulation: TreeRegulationLike;
  /** Jenis relasi dari induk ke node ini; null untuk akar. */
  relationType: string | null;
  /** Peringatan bila ada leluhur (induk) yang berstatus Dicabut. */
  warning: string | null;
  /** true bila ada relasi melingkar yang diputus saat membangun subtree ini. */
  cycleDetected: boolean;
  children: RelationTreeNode[];
}

export const REVOKED_PARENT_WARNING =
  "Perlu dicek: peraturan induk telah dicabut";

/**
 * Membangun pohon peraturan pelaksana (`UU → PP → Perpres → Permen → Perda`)
 * berdasarkan relasi `melaksanakan`: source = peraturan pelaksana, target = induk.
 * - Melacak leluhur dari peraturan aktif hingga akar tertinggi.
 * - Memutus relasi melingkar (cycle) dengan himpunan path agar tidak infinite loop.
 * - Memberi peringatan pada turunan bila peraturan induk/leluhurnya Dicabut.
 */
export function buildImplementationTree(
  currentId: number,
  regulations: TreeRegulationLike[],
  relations: TreeRelationLike[],
): RelationTreeNode | null {
  const regById = new Map(regulations.map((reg) => [reg.id, reg]));
  if (!regById.has(currentId)) return null;

  const implRelations = relations.filter(
    (rel) => rel.relation_type === "melaksanakan",
  );

  // Anak (pelaksana): relasi di mana target = induk.
  const childrenByParent = new Map<number, TreeRelationLike[]>();
  // Induk: relasi di mana source = pelaksana (target = induk).
  const parentByChild = new Map<number, TreeRelationLike>();
  for (const rel of implRelations) {
    if (!regById.has(rel.target_regulation_id) || !regById.has(rel.source_regulation_id)) {
      continue;
    }
    const list = childrenByParent.get(rel.target_regulation_id) ?? [];
    list.push(rel);
    childrenByParent.set(rel.target_regulation_id, list);
    if (!parentByChild.has(rel.source_regulation_id)) {
      parentByChild.set(rel.source_regulation_id, rel);
    }
  }

  // Cari akar tertinggi dengan penjaga cycle.
  let rootId = currentId;
  const ancestorVisited = new Set<number>([rootId]);
  let cursor = currentId;
  let rootHadCycle = false;
  while (true) {
    const parentRel = parentByChild.get(cursor);
    if (!parentRel) break;
    const parentId = parentRel.target_regulation_id;
    if (ancestorVisited.has(parentId)) {
      rootHadCycle = true;
      break;
    }
    ancestorVisited.add(parentId);
    rootId = parentId;
    cursor = parentId;
  }

  const buildNode = (
    regId: number,
    relationType: string | null,
    ancestorRevoked: boolean,
    path: Set<number>,
    depth: number,
  ): RelationTreeNode | null => {
    const reg = regById.get(regId);
    if (!reg) return null;

    const node: RelationTreeNode = {
      regulation: reg,
      relationType,
      warning: ancestorRevoked ? REVOKED_PARENT_WARNING : null,
      cycleDetected: false,
      children: [],
    };

    if (depth >= 12) {
      node.cycleDetected = true;
      return node;
    }

    const childRels = childrenByParent.get(regId) ?? [];
    for (const rel of childRels) {
      const childId = rel.source_regulation_id;
      if (path.has(childId) || childId === regId) {
        // Relasi melingkar: jangan rekursi lagi.
        node.cycleDetected = true;
        continue;
      }
      const nextPath = new Set(path);
      nextPath.add(childId);
      const childNode = buildNode(
        childId,
        rel.relation_type,
        ancestorRevoked || reg.status === "Dicabut",
        nextPath,
        depth + 1,
      );
      if (childNode) node.children.push(childNode);
    }
    return node;
  };

  // Path rekursi dimulai hanya dari akar; leluhur yang sudah dilewati saat
  // mencari akar bukan berarti siklus pada penelusuran ke bawah.
  const rootPath = new Set<number>([rootId]);
  const rootNode = buildNode(rootId, null, false, rootPath, 0);
  if (rootNode && rootHadCycle) {
    rootNode.cycleDetected = true;
  }
  return rootNode;
}

/** Menghitung total node dalam pohon (untuk label ringkas). */
export function countTreeNodes(node: RelationTreeNode): number {
  return (
    1 + node.children.reduce((total, child) => total + countTreeNodes(child), 0)
  );
}
