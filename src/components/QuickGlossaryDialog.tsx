import { useEffect, useRef, useState } from "react";
import { ScrollText, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { searchGlossaryFts, type GlossaryTerm } from "../lib/db";

interface QuickGlossaryDialogProps {
  open: boolean;
  onClose: () => void;
  initialQuery?: string;
}

export function QuickGlossaryDialog({
  open,
  onClose,
  initialQuery = "",
}: QuickGlossaryDialogProps) {
  const [query, setQuery] = useState(initialQuery);
  const [terms, setTerms] = useState<GlossaryTerm[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, initialQuery]);

  // Pencarian instan ke glossary_fts (debounce 120 ms).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const rows = await searchGlossaryFts(query, 30);
        if (!cancelled) setTerms(rows);
      } catch {
        if (!cancelled) setTerms([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScrollText className="h-4 w-4 text-primary" />
            Kamus Istilah Hukum Cepat
          </DialogTitle>
          <DialogDescription>
            Cari istilah Latin/Belanda langsung dari FTS5 tanpa meninggalkan
            halaman baca. Pintasan: <kbd className="font-mono text-xs">Ctrl+Shift+K</kbd>.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ketik istilah (mis. onrechtmatige daad, inkracht, lex specialis)…"
            aria-label="Cari istilah hukum"
            className="h-10 w-full rounded-xl border border-input bg-background pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>

        <div className="max-h-80 overflow-y-auto pr-1">
          {loading ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Mencari istilah…
            </p>
          ) : terms.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Tidak ada istilah yang cocok untuk &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {terms.map((term) => (
                <li
                  key={term.id}
                  className="rounded-xl border border-slate-200/70 bg-card p-3 dark:border-slate-800 dark:bg-dark-card"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{term.term}</span>
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.65rem] font-medium text-primary">
                      {term.language}
                    </span>
                    {term.category && (
                      <span className="text-[0.65rem] text-slate-400">
                        {term.category}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {term.definition}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
