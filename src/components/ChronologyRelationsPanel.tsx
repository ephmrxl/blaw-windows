import { useMemo } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  CornerDownRight,
  GitCompare,
  History,
  TriangleAlert,
  TreePine,
} from "lucide-react";
import {
  buildChangeTimeline,
  buildImplementationTree,
  countTreeNodes,
  type RelationTreeNode,
  type TimelineNode,
} from "../lib/legal-graph";
import type {
  ArticleAmendment,
  Regulation,
  RegulationRelation,
  RegulationRelationFull,
} from "../lib/db";
import { StatusBadge } from "./StatusBadge";

interface ChronologyRelationsPanelProps {
  regulation: Regulation;
  relations: RegulationRelation[];
  allRelations: RegulationRelationFull[];
  amendments: ArticleAmendment[];
  allRegulations: Regulation[];
  onNavigateRegulation: (regulationId: number) => void;
  onOpenDiff: (amendmentId: number) => void;
}

const DOT_STYLES: Record<TimelineNode["kind"], string> = {
  enactment: "bg-primary",
  relation: "bg-amber-500",
  repeal: "bg-rose-500",
  mk: "bg-violet-500",
  amendment: "bg-sky-500",
  status: "bg-emerald-500",
};

const KIND_LABELS: Record<TimelineNode["kind"], string> = {
  enactment: "Awal",
  relation: "Perubahan",
  repeal: "Pencabutan",
  mk: "Putusan MK",
  amendment: "Pasal berubah",
  status: "Status kini",
};

/**
 * Panel Kronologi & Relasi pada split-view LegalReader:
 * - Timeline perubahan visual (pengundangan → perubahan/MK/pencabutan → status kini)
 * - Pohon peraturan pelaksana (relasi `melaksanakan`) dengan penanda induk dicabut.
 */
export function ChronologyRelationsPanel({
  regulation,
  relations,
  allRelations,
  amendments,
  allRegulations,
  onNavigateRegulation,
  onOpenDiff,
}: ChronologyRelationsPanelProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  const timeline = useMemo(
    () =>
      buildChangeTimeline(regulation, relations, amendments, allRegulations),
    [regulation, relations, amendments, allRegulations],
  );

  const tree = useMemo(
    () =>
      buildImplementationTree(
        regulation.id,
        allRegulations.map((reg) => ({
          id: reg.id,
          type: reg.type,
          number: reg.number,
          year: reg.year,
          title: reg.title,
          status: reg.status,
        })),
        allRelations,
      ),
    [regulation.id, allRegulations, allRelations],
  );

  const hasImplementationRelation = useMemo(
    () =>
      allRelations.some(
        (rel) =>
          rel.relation_type === "melaksanakan" &&
          (rel.source_regulation_id === regulation.id ||
            rel.target_regulation_id === regulation.id),
      ),
    [allRelations, regulation.id],
  );

  return (
    <motion.div
      initial={reduceMotion ? undefined : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springTransition}
      className="flex flex-col gap-5"
    >
      {/* Timeline Perubahan */}
      <section>
        <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
          <History className="h-3.5 w-3.5 text-primary" />
          Kronologi Perubahan
        </h3>
        <p className="mb-3 text-[0.68rem] leading-relaxed text-slate-500 dark:text-slate-400">
          Garis waktu dari penetapan/pengundangan awal hingga status berlaku saat
          ini. Klik titik perubahan untuk membuka peraturan terkait atau Diff Viewer.
        </p>

        <ol className="relative ml-1.5 border-l border-slate-200 pl-4 dark:border-slate-700">
          {timeline.map((node) => {
            const clickable = node.targetRegulationId !== null || node.amendmentId !== null;
            return (
              <li key={node.id} className="relative pb-4 last:pb-0">
                <span
                  className={`absolute top-1.5 -left-[1.34rem] h-3 w-3 rounded-full ring-2 ring-surface dark:ring-dark-surface ${DOT_STYLES[node.kind]}`}
                  aria-hidden="true"
                />
                <div className="rounded-xl border border-slate-200/70 bg-card p-2.5 text-xs shadow-sm dark:border-slate-800 dark:bg-dark-card">
                  <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[0.62rem] font-medium text-slate-400">
                      {node.dateLabel}
                    </span>
                    <span className="rounded-full bg-slate-200/70 px-1.5 py-0.5 text-[0.58rem] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                      {KIND_LABELS[node.kind]}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold">{node.title}</span>
                    {node.status && <StatusBadge status={node.status} />}
                  </div>
                  {node.subtitle && (
                    <p className="mt-0.5 text-[0.7rem] leading-relaxed text-slate-600 dark:text-slate-300">
                      {node.subtitle}
                    </p>
                  )}
                  {node.description && (
                    <p className="mt-0.5 text-[0.68rem] leading-relaxed text-slate-500 dark:text-slate-400">
                      {node.description}
                    </p>
                  )}
                  {clickable && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {node.amendmentId !== null && (
                        <button
                          type="button"
                          onClick={() => onOpenDiff(node.amendmentId as number)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/10 px-2 py-0.5 text-[0.65rem] font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                        >
                          <GitCompare className="h-3 w-3" /> Lihat Diff
                        </button>
                      )}
                      {node.targetRegulationId !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            onNavigateRegulation(node.targetRegulationId as number)
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-0.5 text-[0.65rem] font-semibold text-primary transition-colors hover:bg-primary/20"
                        >
                          Buka peraturan →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Pohon Peraturan Pelaksana */}
      <section>
        <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
          <TreePine className="h-3.5 w-3.5 text-primary" />
          Pohon Peraturan Pelaksana
        </h3>
        <p className="mb-3 text-[0.68rem] leading-relaxed text-slate-500 dark:text-slate-400">
          Hierarki UU → PP → Perpres → Permen → Perda berdasarkan relasi
          &ldquo;melaksanakan&rdquo;. Turunan dari peraturan induk yang dicabut diberi
          tanda peringatan.
        </p>

        {tree && (hasImplementationRelation || tree.children.length > 0) ? (
          <div>
            <p className="mb-1.5 text-[0.62rem] text-slate-400">
              {countTreeNodes(tree)} peraturan dalam pohon
            </p>
            <ul className="flex flex-col gap-1.5">
              <TreeNodeView
                node={tree}
                depth={0}
                currentId={regulation.id}
                onNavigateRegulation={onNavigateRegulation}
              />
            </ul>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-300 p-3 text-[0.7rem] leading-relaxed text-slate-500 dark:border-slate-700">
            Belum ada relasi pelaksana (&ldquo;melaksanakan&rdquo;) yang tertaut untuk
            peraturan ini. Tambahkan relasi lewat menu relasi/Tautkan Perubahan
            atau impor dari portal online.
          </p>
        )}
      </section>
    </motion.div>
  );
}

function TreeNodeView({
  node,
  depth,
  currentId,
  onNavigateRegulation,
}: {
  node: RelationTreeNode;
  depth: number;
  currentId: number;
  onNavigateRegulation: (regulationId: number) => void;
}) {
  const reg = node.regulation;
  return (
    <li>
      <div
        className={`flex flex-wrap items-center gap-1.5 rounded-xl border p-2 text-xs ${
          reg.id === currentId
            ? "border-primary/50 bg-primary/5"
            : "border-slate-200/70 bg-card dark:border-slate-800 dark:bg-dark-card"
        }`}
      >
        {depth > 0 && (
          <CornerDownRight className="h-3 w-3 shrink-0 text-slate-400" />
        )}
        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[0.62rem] font-semibold text-primary">
          {reg.type}
        </span>
        <button
          type="button"
          onClick={() => onNavigateRegulation(reg.id)}
          className="min-w-0 flex-1 text-left text-[0.72rem] font-medium transition-colors hover:text-primary hover:underline"
        >
          {reg.number}/{reg.year} — {reg.title}
        </button>
        {reg.id === currentId && (
          <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[0.58rem] font-semibold text-primary">
            Sedang dibaca
          </span>
        )}
        <StatusBadge status={reg.status} />
      </div>

      {node.warning && (
        <p className="mt-1 flex items-start gap-1 rounded-lg bg-amber-500/10 px-2 py-1 text-[0.65rem] font-medium text-amber-700 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
          {node.warning}
        </p>
      )}
      {node.cycleDetected && (
        <p className="mt-1 flex items-start gap-1 rounded-lg bg-rose-500/10 px-2 py-1 text-[0.65rem] font-medium text-rose-700 dark:text-rose-300">
          <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
          Relasi melingkar terdeteksi — cabang berulang ditampilkan sekali saja.
        </p>
      )}

      {node.children.length > 0 && (
        <ul className="mt-1.5 ml-3 flex flex-col gap-1.5 border-l border-dashed border-slate-300 pl-3 dark:border-slate-700">
          {node.children.map((child, index) => (
            <TreeNodeView
              key={`${child.regulation.id}-${child.relationType ?? "child"}-${index}`}
              node={child}
              depth={depth + 1}
              currentId={currentId}
              onNavigateRegulation={onNavigateRegulation}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
