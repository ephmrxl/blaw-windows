import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BookOpen, PanelRight, Sparkles } from "lucide-react";
import {
  describeArticleRef,
  extractRefSnippet,
  parseArticleRefs,
  resolveRefArticles,
  type ArticleRef,
} from "../lib/article-refs";
import type { Article } from "../lib/db";
import { StatusBadge } from "./StatusBadge";

interface ArticleRefTextProps {
  text: string;
  articles: Article[];
  onJumpToArticle: (articleId: number) => void;
  onOpenSplitArticle?: (articleId: number) => void;
}

interface ActivePopover {
  ref: ArticleRef;
  resolved: Article[];
  rect: DOMRect;
  segmentIndex: number;
}

const POPOVER_WIDTH_REM = 21;
const SHOW_DELAY_MS = 260;
const HIDE_DELAY_MS = 160;

/**
 * Merender teks pasal dengan rujukan pasal (mis. "Pasal 27 ayat (1)") menjadi
 * tautan biru halus. Hover/fokus menampilkan popover pratinjau tanpa mengubah
 * posisi scroll; klik menggulir & menyorot pasal tujuan.
 */
export function ArticleRefText({
  text,
  articles,
  onJumpToArticle,
  onOpenSplitArticle,
}: ArticleRefTextProps) {
  const reduceMotion = useReducedMotion();
  const segments = useMemo(() => parseArticleRefs(text), [text]);
  const [active, setActive] = useState<ActivePopover | null>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (showTimer.current !== null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
    }
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActive(null);
    };
    const onScroll = () => setActive(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [active]);

  const scheduleShow = (
    target: HTMLElement,
    ref: ArticleRef,
    resolved: Article[],
    segmentIndex: number,
  ) => {
    clearTimers();
    const rect = target.getBoundingClientRect();
    showTimer.current = window.setTimeout(() => {
      setActive({ ref, resolved, rect, segmentIndex });
    }, SHOW_DELAY_MS);
  };

  const showNow = (
    target: HTMLElement,
    ref: ArticleRef,
    resolved: Article[],
    segmentIndex: number,
  ) => {
    clearTimers();
    setActive({
      ref,
      resolved,
      rect: target.getBoundingClientRect(),
      segmentIndex,
    });
  };

  const scheduleHide = () => {
    if (showTimer.current !== null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
    }
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
    }
    hideTimer.current = window.setTimeout(() => setActive(null), HIDE_DELAY_MS);
  };

  const keepOpen = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  const primaryArticle = active?.resolved[0] ?? null;
  const isRange = Boolean(active?.ref.rangeEndKey);
  const snippet = primaryArticle
    ? extractRefSnippet(primaryArticle.content, active?.ref ?? { ayat: null, huruf: null })
    : null;

  // Posisi popover (fixed) — dijepit agar tidak keluar viewport.
  let popoverStyle: CSSProperties | undefined;
  if (active && typeof window !== "undefined") {
    const widthPx = Math.min(
      POPOVER_WIDTH_REM * 16,
      window.innerWidth - 24,
    );
    const left = Math.max(
      12,
      Math.min(active.rect.left, window.innerWidth - widthPx - 12),
    );
    const estimatedHeight = 230;
    const below = active.rect.bottom + 8;
    const above = active.rect.top - estimatedHeight - 8;
    const top = below + estimatedHeight > window.innerHeight && above > 8 ? above : below;
    popoverStyle = {
      position: "fixed",
      top: `${Math.round(top)}px`,
      left: `${Math.round(left)}px`,
      width: `${POPOVER_WIDTH_REM}rem`,
      maxWidth: "calc(100vw - 1.5rem)",
    };
  }

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "text") {
          return <span key={`t-${index}`}>{segment.text}</span>;
        }
        const resolved = resolveRefArticles(segment.ref, articles);
        if (resolved.length === 0) {
          return <span key={`r-${index}`}>{segment.text}</span>;
        }
        const isActive = active !== null && active.segmentIndex === index;
        return (
          <button
            key={`r-${index}`}
            type="button"
            aria-label={`Pratinjau ${describeArticleRef(segment.ref)}`}
            aria-expanded={isActive}
            className="inline cursor-pointer rounded-sm px-0.5 font-medium text-primary underline decoration-primary/40 decoration-dotted underline-offset-2 transition-colors select-text hover:bg-primary/10 hover:decoration-solid focus-visible:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onMouseEnter={(event) =>
              scheduleShow(event.currentTarget, segment.ref, resolved, index)
            }
            onMouseLeave={scheduleHide}
            onFocus={(event) =>
              showNow(event.currentTarget, segment.ref, resolved, index)
            }
            onBlur={scheduleHide}
            onClick={() => {
              clearTimers();
              setActive(null);
              onJumpToArticle(resolved[0].id);
            }}
          >
            {segment.text}
          </button>
        );
      })}

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {active && primaryArticle && popoverStyle && (
              <motion.div
                initial={reduceMotion ? undefined : { opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0, y: 4, scale: 0.98 }}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 380, damping: 32 }
                }
                style={popoverStyle}
                role="dialog"
                aria-label={`Pratinjau ${describeArticleRef(active.ref)}`}
                onMouseEnter={keepOpen}
                onMouseLeave={scheduleHide}
                onMouseDown={(event) => event.stopPropagation()}
                className="z-[95] rounded-xl border border-slate-200 bg-card p-3 text-left text-xs shadow-2xl dark:border-slate-700 dark:bg-dark-card"
              >
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-slate-100">
                    <BookOpen className="h-3.5 w-3.5 text-primary" />
                    {isRange
                      ? `${active.resolved[0].article_number} – ${active.resolved[active.resolved.length - 1].article_number}`
                      : primaryArticle.article_number}
                  </span>
                  <StatusBadge status={primaryArticle.status} />
                  {active.ref.ayat && (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.6rem] font-semibold text-primary">
                      Ayat ({active.ref.ayat})
                      {active.ref.huruf ? ` · huruf ${active.ref.huruf}` : ""}
                    </span>
                  )}
                  {isRange && (
                    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[0.6rem] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {active.resolved.length} pasal
                    </span>
                  )}
                </div>

                {pasteLabel(active.ref) && (
                  <p className="mb-1 text-[0.62rem] text-slate-400">
                    {pasteLabel(active.ref)}
                  </p>
                )}

                {snippet && (
                  <p
                    className={`max-h-36 overflow-y-auto rounded-lg px-2 py-1.5 text-[0.72rem] leading-relaxed whitespace-pre-line ${
                      snippet.focused
                        ? "border-l-2 border-amber-400 bg-amber-50/80 text-slate-700 dark:bg-amber-500/10 dark:text-slate-200"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {snippet.text}
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      clearTimers();
                      setActive(null);
                      onJumpToArticle(primaryArticle.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[0.68rem] font-medium text-white transition-colors hover:bg-primary/85"
                  >
                    <Sparkles className="h-3 w-3" /> Lompat ke pasal
                  </button>
                  {onOpenSplitArticle && (
                    <button
                      type="button"
                      onClick={() => {
                        clearTimers();
                        setActive(null);
                        onOpenSplitArticle(primaryArticle.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[0.68rem] font-medium text-slate-600 transition-colors hover:border-primary/40 hover:text-primary dark:border-slate-700 dark:text-slate-300"
                    >
                      <PanelRight className="h-3 w-3" /> Buka di Split-View
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

function pasteLabel(ref: ArticleRef): string | null {
  if (!ref.ayat && !ref.huruf) return null;
  const parts: string[] = [];
  if (ref.ayat) parts.push(`ayat (${ref.ayat})`);
  if (ref.huruf) parts.push(`huruf ${ref.huruf}`);
  return `Bagian yang dirujuk: ${parts.join(" · ")}`;
}
