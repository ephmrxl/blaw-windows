import { useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { GitCompare } from "lucide-react";
import type { ArticleAmendment } from "../lib/db";
import { computeSemanticDiff, type DiffOp } from "../lib/diff";
import { CHANGE_TYPE_LABELS } from "../lib/legal";

interface DiffViewerProps {
  amendment: ArticleAmendment;
  onOpenAmendingRegulation?: (regulationId: number) => void;
}

const CHANGE_TYPE_BADGE: Record<string, string> = {
  diubah: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  dihapus: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  disisipkan: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  putusan_mk: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
};

const TEXT_CLASS =
  "text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300";

export function DiffViewer({
  amendment,
  onOpenAmendingRegulation,
}: DiffViewerProps) {
  const [mode, setMode] = useState<"side" | "inline">("side");
  const reduceMotion = useReducedMotion();

  const ops = useMemo(
    () =>
      computeSemanticDiff(
        amendment.old_content ?? "",
        amendment.new_content ?? "",
      ),
    [amendment.old_content, amendment.new_content],
  );

  const changeTypeLabel =
    CHANGE_TYPE_LABELS[amendment.change_type] ?? amendment.change_type;

  const renderOp = (op: DiffOp, side: "old" | "new" | "all") => {
    if (side === "old" && op.type === "insert") return null;
    if (side === "new" && op.type === "delete") return null;
    if (op.type === "delete") {
      return (
        <span className="bg-rose-500/15 text-rose-700 line-through decoration-rose-500/70 dark:text-rose-300">
          {op.text}
        </span>
      );
    }
    if (op.type === "insert") {
      return (
        <span className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
          {op.text}
        </span>
      );
    }
    return <span>{op.text}</span>;
  };

  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-2">
        <GitCompare className="h-4 w-4 shrink-0 text-primary" />
        <h3 className="text-sm font-semibold">Legal Diff Viewer</h3>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            CHANGE_TYPE_BADGE[amendment.change_type] ??
            "bg-slate-500/10 text-slate-500"
          }`}
        >
          {changeTypeLabel}
        </span>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {amendment.old_article_number} → {amendment.new_article_number}
        </span>
      </div>

      {amendment.summary && (
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {amendment.summary}
        </p>
      )}

      {amendment.amending_regulation_title && onOpenAmendingRegulation && (
        <button
          type="button"
          onClick={() => onOpenAmendingRegulation(amendment.amending_regulation_id)}
          className="w-fit text-xs font-medium text-primary hover:underline"
        >
          Buka peraturan pengubah: {amendment.amending_regulation_title}
        </button>
      )}

      <div
        className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
        role="tablist"
        aria-label="Mode tampilan diff"
      >
        {(
          [
            { id: "side", label: "Berdampingan" },
            { id: "inline", label: "Segaris" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={mode === tab.id}
            onClick={() => setMode(tab.id)}
            className="relative flex-1 rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            {mode === tab.id && (
              <motion.span
                layoutId="diff-mode-indicator"
                transition={springTransition}
                className="absolute inset-0 rounded-md bg-card shadow-sm dark:bg-slate-700"
              />
            )}
            <span className="relative">{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[0.65rem] text-slate-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/30" aria-hidden="true" />
          Teks dihapus (lama)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/30" aria-hidden="true" />
          Teks ditambah (baru)
        </span>
      </div>

      {mode === "side" ? (
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="min-w-0 rounded-xl border border-slate-200/70 bg-card p-3 dark:border-slate-800 dark:bg-dark-card">
            <p className="mb-2 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
              Teks lama
            </p>
            <div className={TEXT_CLASS}>
              {ops.map((op, index) => (
                <span key={index}>{renderOp(op, "old")}</span>
              ))}
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-slate-200/70 bg-card p-3 dark:border-slate-800 dark:bg-dark-card">
            <p className="mb-2 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
              Teks baru
            </p>
            <div className={TEXT_CLASS}>
              {ops.map((op, index) => (
                <span key={index}>{renderOp(op, "new")}</span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200/70 bg-card p-3 dark:border-slate-800 dark:bg-dark-card">
          <div className={TEXT_CLASS}>
            {ops.map((op, index) => (
              <span key={index}>{renderOp(op, "all")}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
