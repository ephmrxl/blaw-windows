import { useEffect, useState } from "react";
import { ExternalLink, Gavel, Quote, Scale, ScrollText } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { DecisionWithLinks } from "../lib/db";
import { formatTanggal } from "../lib/legal-graph";
import { DecisionCourtBadge, courtFullLabel } from "./DecisionCourtBadge";

interface DecisionSummaryDialogProps {
  open: boolean;
  decisions: DecisionWithLinks[];
  initialDecisionId?: number | null;
  onClose: () => void;
  onOpenRegulation?: (regulationId: number) => void;
  onOpenArticle?: (articleId: number) => void;
  onOpenBankPutusan?: (decisionId: number) => void;
}

/**
 * Ringkasan Putusan: Ratio Decidendi & Amar Putusan, dapat dibuka dari badge
 * pasal di LegalReader maupun dari halaman Bank Putusan.
 */
export function DecisionSummaryDialog({
  open,
  decisions,
  initialDecisionId = null,
  onClose,
  onOpenRegulation,
  onOpenArticle,
  onOpenBankPutusan,
}: DecisionSummaryDialogProps) {
  const [selectedId, setSelectedId] = useState<number | null>(
    initialDecisionId ?? decisions[0]?.id ?? null,
  );

  useEffect(() => {
    if (!open) return;
    setSelectedId(initialDecisionId ?? decisions[0]?.id ?? null);
  }, [open, initialDecisionId, decisions]);

  const selected =
    decisions.find((item) => item.id === selectedId) ?? decisions[0] ?? null;

  if (!selected) return null;

  const tags = (selected.tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            <Scale className="h-4 w-4 shrink-0 text-primary" />
            Ringkasan Putusan &amp; Yurisprudensi
          </DialogTitle>
          <DialogDescription>
            {selected.case_number} · {courtFullLabel(selected.court)}
            {selected.year ? ` · ${selected.year}` : ""}
          </DialogDescription>
        </DialogHeader>

        {decisions.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {decisions.map((decision) => (
              <button
                key={decision.id}
                type="button"
                onClick={() => setSelectedId(decision.id)}
                className={`rounded-full border px-2.5 py-1 text-[0.68rem] font-medium transition-colors ${
                  decision.id === selected.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-slate-200 text-slate-500 hover:border-primary/40 dark:border-slate-700 dark:text-slate-300"
                }`}
              >
                {decision.case_number}
              </button>
            ))}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <DecisionCourtBadge court={selected.court} showFullLabel />
              <span className="text-xs font-semibold">{selected.case_number}</span>
              {selected.decision_date && (
                <span className="text-[0.68rem] text-slate-400">
                  {formatTanggal(selected.decision_date)}
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold leading-snug">
              {selected.title}
            </h3>
            {selected.parties && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {selected.parties}
              </p>
            )}
          </div>

          {selected.short_facts && (
            <section>
              <p className="mb-1 flex items-center gap-1 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                <ScrollText className="h-3 w-3" /> Fakta Singkat / Pokok Perkara
              </p>
              <p className="rounded-xl border border-slate-200/70 bg-surface/60 p-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-dark-surface/60 dark:text-slate-300">
                {selected.short_facts}
              </p>
            </section>
          )}

          {selected.ratio_decidendi && (
            <section>
              <p className="mb-1 flex items-center gap-1 text-[0.65rem] font-semibold tracking-wide text-primary uppercase">
                <Quote className="h-3 w-3" /> Ratio Decidendi
              </p>
              <div className="rounded-xl border border-primary/25 border-l-4 border-l-primary bg-primary/5 p-3 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {selected.ratio_decidendi}
              </div>
            </section>
          )}

          {selected.ruling && (
            <section>
              <p className="mb-1 flex items-center gap-1 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                <Gavel className="h-3 w-3" /> Amar Putusan
              </p>
              <p className="rounded-xl border border-slate-200/70 bg-card p-3 text-xs leading-relaxed font-medium text-slate-700 dark:border-slate-800 dark:bg-dark-card dark:text-slate-200">
                {selected.ruling}
              </p>
            </section>
          )}

          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[0.65rem] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {selected.links.length > 0 && (
            <section>
              <p className="mb-1 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                Tertaut ke peraturan / pasal
              </p>
              <ul className="flex flex-col gap-1.5">
                {selected.links.map((link) => (
                  <li
                    key={link.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-card px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-dark-card"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {link.regulation_title ?? `Peraturan #${link.regulation_id}`}
                        {link.article_number ? ` — ${link.article_number}` : ""}
                      </p>
                      {link.notes && (
                        <p className="mt-0.5 text-[0.65rem] text-slate-500 dark:text-slate-400">
                          {link.notes}
                        </p>
                      )}
                    </div>
                    {link.article_id && onOpenArticle ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onOpenArticle(link.article_id as number)}
                      >
                        Buka Pasal
                      </Button>
                    ) : onOpenRegulation ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onOpenRegulation(link.regulation_id)}
                      >
                        Buka Peraturan
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <DialogFooter>
          {selected.pdf_url && (
            <Button
              variant="outline"
              onClick={() => {
                void openUrl(selected.pdf_url as string).catch(() => undefined);
              }}
            >
              <ExternalLink /> Buka PDF
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Tutup
          </Button>
          {onOpenBankPutusan && (
            <Button onClick={() => onOpenBankPutusan(selected.id)}>
              <Scale /> Buka di Bank Putusan
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
