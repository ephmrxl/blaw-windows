import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BookOpen, FileText, Globe, Scale, ScrollText, Search } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  isTauriRuntime,
  searchAll,
  type PaletteResults,
  type Selection,
} from "../lib/db";

interface CommandPaletteProps {
  open: boolean;
  dbReady: boolean;
  onClose: () => void;
  onSelectResult: (selection: Selection) => void;
  onOnlineSearch: (query: string) => void;
}

type PaletteItem = {
  kind: Selection["kind"];
  id: number;
  icon: LucideIcon;
  title: string;
  meta: string;
  snippet: string;
  group: string;
};

export function CommandPalette({
  open,
  dbReady,
  onClose,
  onSelectResult,
  onOnlineSearch,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PaletteResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const reduceMotion = useReducedMotion();

  // Reset state + fokus saat palet dibuka.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults(null);
    setActiveIndex(0);
    setSearching(false);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Pencarian dengan debounce 150 ms.
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchAll(trimmed);
        if (!cancelled) setResults(found);
      } catch {
        if (!cancelled) setResults(null);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  // Item datar untuk navigasi keyboard lintas grup.
  const items = useMemo<PaletteItem[]>(() => {
    if (!results) return [];
    const flat: PaletteItem[] = [];
    for (const hit of results.regulations) {
      flat.push({
        kind: "regulation",
        id: hit.regulation.id,
        icon: BookOpen,
        title: hit.regulation.title,
        meta: hit.regulation.status,
        snippet: hit.snippet || hit.regulation.about || "",
        group: "Peraturan",
      });
    }
    for (const hit of results.articles) {
      flat.push({
        kind: "article",
        id: hit.article.id,
        icon: FileText,
        title: `${hit.article.article_number} — ${hit.regulationTitle}`,
        meta: hit.article.status,
        snippet: hit.snippet || hit.article.content,
        group: "Pasal",
      });
    }
    for (const hit of results.glossary) {
      flat.push({
        kind: "glossary",
        id: hit.term.id,
        icon: ScrollText,
        title: hit.term.term,
        meta: hit.term.language,
        snippet: hit.snippet || hit.term.definition,
        group: "Kamus Hukum",
      });
    }
    for (const hit of results.decisions) {
      flat.push({
        kind: "decision",
        id: hit.decision.id,
        icon: Scale,
        title: `${hit.decision.case_number} — ${hit.decision.title}`,
        meta: `${hit.decision.court}${hit.decision.year ? ` ${hit.decision.year}` : ""}`,
        snippet: hit.snippet || hit.decision.short_facts || "",
        group: "Bank Putusan",
      });
    }
    return flat;
  }, [results]);

  useEffect(() => {
    setActiveIndex(0);
  }, [results]);

  useEffect(() => {
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    // Slot ekstra: aksi "Cari ... secara online" berada tepat setelah item lokal.
    const totalOptions = items.length + (query.trim() ? 1 : 0);
    if (totalOptions === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % totalOptions);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) =>
        (index - 1 + totalOptions) % totalOptions,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = items[activeIndex];
      if (item) {
        onSelectResult({ kind: item.kind, id: item.id });
      } else if (activeIndex === items.length && query.trim()) {
        onOnlineSearch(query.trim());
      }
    }
  };

  const modalTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  let lastGroup = "";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-[15vh]"
          onClick={onClose}
        >
          <motion.div
            initial={reduceMotion ? undefined : { opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, scale: 0.97, y: -8 }}
            transition={modalTransition}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleKeyDown}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-primary/25 bg-card shadow-2xl dark:border-primary/30 dark:bg-dark-card"
            role="dialog"
            aria-modal="true"
            aria-label="Pencarian Blaw!"
          >
            <div className="flex items-center gap-3 border-b border-slate-200 px-4 dark:border-slate-700">
              <Search className="h-4 w-4 shrink-0 text-primary" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari peraturan, pasal, atau istilah hukum…"
                className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
                aria-label="Kata kunci pencarian"
              />
              {searching && (
                <span className="shrink-0 text-xs text-slate-400">Mencari…</span>
              )}
              <kbd className="shrink-0 rounded border border-slate-300 px-1.5 py-0.5 text-[0.65rem] text-slate-400 dark:border-slate-600">
                Esc
              </kbd>
            </div>

            {query.trim().length > 0 && (
              <div className="border-t border-slate-200 p-2 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => onOnlineSearch(query.trim())}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    activeIndex >= items.length
                      ? "bg-primary/10"
                      : "hover:bg-slate-100 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Globe className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      Cari &ldquo;{query.trim()}&rdquo; secara online →
                    </span>
                    <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                      Teleus JDIH BPK &amp; peraturan.go.id via backend Rust Blaw!
                    </span>
                  </span>
                </button>
              </div>
            )}

            <div className="max-h-80 overflow-y-auto p-2">
              {!dbReady && (
                <p className="px-3 py-6 text-center text-xs leading-relaxed text-slate-500">
                  {isTauriRuntime()
                    ? "Menyiapkan database lokal…"
                    : "Pencarian memerlukan konteks Tauri. Jalankan aplikasi dengan npm run tauri dev."}
                </p>
              )}
              {dbReady && results === null && (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  Ketik minimal satu kata untuk mencari lintas peraturan,
                  pasal, dan kamus hukum.
                </p>
              )}
              {dbReady && results !== null && items.length === 0 && (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  Tidak ada hasil untuk "{query.trim()}".
                </p>
              )}
              {items.map((item, index) => {
                const showGroup = item.group !== lastGroup;
                lastGroup = item.group;
                const Icon = item.icon;
                return (
                  <div key={`${item.kind}-${item.id}`}>
                    {showGroup && (
                      <p className="px-3 pt-2 pb-1 text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                        {item.group}
                      </p>
                    )}
                    <button
                      ref={(element) => {
                        itemRefs.current[index] = element;
                      }}
                      type="button"
                      onClick={() =>
                        onSelectResult({ kind: item.kind, id: item.id })
                      }
                      onMouseEnter={() => setActiveIndex(index)}
                      className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        index === activeIndex
                          ? "bg-primary/10"
                          : "hover:bg-slate-100 dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {item.title}
                        </span>
                        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                          {item.snippet}
                        </span>
                      </span>
                      <span className="mt-0.5 shrink-0 text-[0.65rem] text-slate-400">
                        {item.meta}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-4 border-t border-slate-200 px-4 py-2 text-[0.65rem] text-slate-400 dark:border-slate-700">
              <span>↑↓ navigasi</span>
              <span>Enter pilih</span>
              <span>Esc tutup</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
