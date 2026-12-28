import { useCallback, useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowRight,
  BookOpen,
  Database,
  ExternalLink,
  Globe,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ONLINE_JENIS_OPTIONS,
  ONLINE_PROVIDERS,
  describeOnlineError,
  isOnlineAvailable,
  searchRegulationsOnline,
  type OnlineSearchItem,
} from "../lib/online";

interface OnlineSearchViewProps {
  autoQuery: string | null;
  onConsumedAutoQuery: () => void;
  onPreview: (sourceUrl: string, provider: string, title: string) => void;
  onNotify: (message: string) => void;
}

const FIELD_CLASS =
  "h-9 rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card";

// Label keterangan untuk setiap provider.
const PROVIDER_DESCRIPTIONS: [string, string][] = [
  ["bpk", "JDIH BPK: menyediakan peraturan lengkap dengan PDF unduh"],
  [
    "peraturan_goid",
    "peraturan.go.id: menyediakan peraturan lengkap dengan PDF unduh",
  ],
  [
    "pasal_id",
    "Pasal.id: menyediakan Metadata & Status HUKUM (tanpa PDF/teks lengkap)",
  ],
];

export function OnlineSearchView({
  autoQuery,
  onConsumedAutoQuery,
  onPreview,
  onNotify,
}: OnlineSearchViewProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  const [keywords, setKeywords] = useState("");
  const [provider, setProvider] = useState("bpk");
  const [jenis, setJenis] = useState("semua");
  const [tahun, setTahun] = useState("");
  const [results, setResults] = useState<OnlineSearchItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; fallbackUrl: string | null } | null>(
    null,
  );

  // Pencarian hanya berjalan saat submit (tombol Cari / Enter) — tidak per keystroke.
  const runSearch = useCallback(
    async (overrideKeywords?: string) => {
      const term = (overrideKeywords ?? keywords).trim();
      if (!term && !tahun.trim()) {
        setError({
          message: "Masukkan kata kunci atau tahun peraturan terlebih dahulu.",
          fallbackUrl: null,
        });
        return;
      }
      if (!isOnlineAvailable()) {
        setError({
          message:
            "Pencarian online memerlukan konteks Tauri. Jalankan aplikasi dengan npm run tauri dev.",
          fallbackUrl: null,
        });
        return;
      }
      setLoading(true);
      setError(null);
      setResults(null);
      try {
        const found = await searchRegulationsOnline({
          provider,
          keywords: term,
          jenis: jenis === "semua" ? null : jenis,
          tahun: tahun.trim() || null,
          nomor: null,
        });
        setResults(found);
        if (found.length === 0) {
          onNotify("Tidak ada hasil yang cocok dari portal JDIH.");
        }
      } catch (searchError) {
        setError(describeOnlineError(searchError));
      } finally {
        setLoading(false);
      }
    },
    [keywords, provider, jenis, tahun, onNotify],
  );

  // Jalankan pencarian otomatis saat dipicu dari Command Palette.
  useEffect(() => {
    if (!autoQuery) return;
    setKeywords(autoQuery);
    void runSearch(autoQuery);
    onConsumedAutoQuery();
  }, [autoQuery, onConsumedAutoQuery, runSearch]);

  const providerLabel =
    ONLINE_PROVIDERS.find((item) => item.id === provider)?.domain ?? provider;
  const providerDescription =
    PROVIDER_DESCRIPTIONS.find(([id]) => id === provider)?.[1] ?? "";

  return (
    <div className="flex flex-col gap-4">
      {/* Panel pencarian */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/70 bg-card p-4 shadow-sm dark:border-slate-800 dark:bg-dark-card">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Globe className="h-4 w-4 text-primary" />
          Cari Peraturan Perundang-undangan Online
        </h2>

        <div className="flex flex-wrap items-end gap-2.5">
          <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-xs font-medium text-slate-500">
            Kata kunci
            <input
              value={keywords}
              onChange={(event) => setKeywords(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
              placeholder="mis. informasi dan transaksi elektronik, narkotika…"
              aria-label="Kata kunci pencarian online"
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Sumber portal
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
              className={FIELD_CLASS}
            >
              {ONLINE_PROVIDERS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Jenis
            <select
              value={jenis}
              onChange={(event) => setJenis(event.target.value)}
              className={FIELD_CLASS}
            >
              {ONLINE_JENIS_OPTIONS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex w-24 flex-col gap-1 text-xs font-medium text-slate-500">
            Tahun
            <input
              value={tahun}
              onChange={(event) => setTahun(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
              inputMode="numeric"
              placeholder="2008"
              aria-label="Tahun peraturan"
              className={FIELD_CLASS}
            />
          </label>
          <Button onClick={() => void runSearch()} disabled={loading}>
            {loading ? (
              <>
                <RefreshCw className="animate-spin" /> Mencari…
              </>
            ) : (
              <>
                <Search /> Cari
              </>
            )}
          </Button>
        </div>

        <p className="text-[0.68rem] leading-relaxed text-slate-400">
          Pencarian dijalankan manual (tombol <strong>Cari</strong> / Enter) ke{" "}
          <code className="text-[0.65rem]">{providerLabel}</code> melalui backend
          Rust aplikasi — bukan per ketikan. Hasil dikache 5 menit agar sopan ke
          server portal.{providerDescription && <br />}{providerDescription}</p>
      </div>

      {/* Error state */}
      {error && (
        <motion.div
          initial={reduceMotion ? undefined : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springTransition}
          className="flex flex-wrap items-start gap-3 rounded-2xl border border-amber-300/60 bg-amber-50/70 p-4 dark:border-amber-500/30 dark:bg-amber-500/30 dark:text-amber-200/90"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
              Pencarian online terganggu
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-800/90 dark:text-amber-200/90">
              {error.message}
            </p>
          </div>
          {error.fallbackUrl && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void openUrl(error.fallbackUrl as string).catch(() =>
                  onNotify("Tidak dapat membuka browser default."),
                )
              }
            >
              <ExternalLink /> Buka di Browser
            </Button>
          )}
        </motion.div>
      </div>

      {/* Loading state */}
      {loading && (
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200/70 bg-card p-6 dark:border-slate-800 dark:bg-dark-card">
          <RefreshCw className="h-4 w-4 animate-spin text-primary" />
          <p className="text-sm text-slate-500">
            Menghubungi portal JDIH & mengurai hasil pencarian…
          </p>
        </div>
      )}

      {/* Hasil */}
      {results && results.length === 0 && !loading && (
        <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
          Tidak ada hasil untuk pencarian ini. Coba kata kunci lain, ubah jenis
          peraturan, atau gunakan portal sumber lain.
        </div>
      )}

      {results && results.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-slate-500">
            {results.length} hasil ditemukan dari {providerLabel}
          </p>
          {results.map((item) => (
            <motion.button
              key={item.source_url}
              type="button"
              initial={reduceMotion ? undefined : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={springTransition}
              onClick={() => onPreview(item.source_url, item.source_provider, item.title)}
              className="group flex items-start justify-between gap-3 rounded-2xl border border-slate-200/70 bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/40 dark:border-slate-800 dark:bg-dark-card dark:hover:border-primary/50"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{item.title}</p>
                {item.about && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {item.about}
                  </p>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.65rem] font-semibold text-primary">
                    {item.reg_type}
                    {item.number ? ` No. ${item.number}` : ""}
                    {item.year ? ` Tahun ${item.year}` : ""}
                  </span>
                  {item.status_snippet && (
                    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[0.65rem] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {item.status_snippet}
                    </span>
                  )}
                  {item.pdf_url && item.source_provider !== "pasal_id" && (
                    <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[0.65rem] font-medium text-emerald-700 dark:text-emerald-300">
                      PDF tersedia
                    </span>
                  )}
                  {item.source_provider === "pasal_id" && (
                    <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[0.65rem] font-medium text-rose-400 dark:text-rose-500">
                      Metadata & Status
                    </span>
                  )}
                  <span className="text-[0.65rem] text-slate-400">
                    {ONLINE_PROVIDERS.find(
                      (p) => p.id === item.source_provider,
                    )?.label ?? item.source_provider}
                  </span>
                </div>
              </div>
              <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-primary" />
            </motion.button>
          ))}
        </div>
      )}

      {/* Empty state awal */}
      {!results && !loading && !error && (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Database className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium">Cari di luar koleksi lokal</p>
          <p className="max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Temukan peraturan terbaru langsung dari JDIH BPK atau peraturan.go.id,
            lalu simpan metadata, status, relasi, dan PDF-nya ke Blaw! dengan satu
            klik.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setKeywords("pelindungan data pribadi");
                void runSearch("pelindungan data pribadi");
              }}
            >
              <BookOpen /> Coba: pelindungan data pribadi
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setKeywords("narkotika");
                setTahun("2009");
                void runSearch("narkotika");
              }}
            >
              Coba: narkotika 2009
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default OnlineSearchView;