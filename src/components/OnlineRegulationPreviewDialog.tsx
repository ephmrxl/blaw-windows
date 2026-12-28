import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  CircleCheck,
  Download,
  ExternalLink,
  Globe,
  RefreshCw,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  findExistingRegulationMatch,
  insertOnlineRegulation,
  linkOnlineRelationsToLocal,
  updateRegulationFromOnline,
  type Regulation,
  type RegulationStatus,
} from "../lib/db";
import { downloadPdf, onDownloadProgress, type PdfDownloadProgress } from "../lib/pdf-storage";
import { deriveFileNameFromUrl, formatBytes } from "../lib/pdf-utils";
import {
  describeOnlineError,
  fetchRegulationDetailOnline,
  type OnlineRegulationDetail,
} from "../lib/online";
import { relationLabel } from "../lib/legal";
import { StatusBadge } from "./StatusBadge";

interface OnlineRegulationPreviewDialogProps {
  sourceUrl: string | null;
  provider: string;
  fallbackTitle: string;
  open: boolean;
  onClose: () => void;
  onOpenLocalRegulation: (regulationId: number) => void;
  onNotify: (message: string) => void;
}

export function OnlineRegulationPreviewDialog({
  sourceUrl,
  provider,
  fallbackTitle,
  open,
  onClose,
  onOpenLocalRegulation,
  onNotify,
}: OnlineRegulationPreviewDialogProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  const [detail, setDetail] = useState<OnlineRegulationDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; fallbackUrl: string | null } | null>(null);
  const [existing, setExisting] = useState<Regulation | null>(null);
  const [checkingLocal, setCheckingLocal] = useState(false);

  const [downloadPdfToo, setDownloadPdfToo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<PdfDownloadProgress | null>(null);

  useEffect(() => {
    if (!open || !sourceUrl) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);
    setExisting(null);
    setDownloadPdfToo(false);

    void (async () => {
      try {
        const fetched = await fetchRegulationDetailOnline(provider, sourceUrl);
        if (cancelled) return;
        setDetail(fetched);
        setCheckingLocal(true);
        const match = await findExistingRegulationMatch({
          source_url: fetched.source_url,
          type: fetched.reg_type,
          number: fetched.number,
          year: fetched.year,
        });
        if (!cancelled) {
          setExisting(match);
          setCheckingLocal(false);
        }
      } catch (fetchError) {
        if (!cancelled) {
          const described = describeOnlineError(fetchError);
          setError(described);
          setCheckingLocal(false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, sourceUrl, provider]);

  // Progres unduhan PDF (memakai ulang command Rust `download_pdf` Sesi 4).
  useEffect(() => {
    if (!saving || !downloadPdfToo) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    onDownloadProgress(setProgress).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [saving, downloadPdfToo]);

  const metaParts = useMemo(() => {
    if (!detail) return [] as string[];
    return [
      detail.enacted_date ? `Diundangkan ${detail.enacted_date}` : null,
      detail.ln_info,
      detail.tln_info,
    ].filter(Boolean) as string[];
  }, [detail]);

  const handleSave = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      let regulationId = existing?.id ?? null;
      const baseInput = {
        type: detail.reg_type,
        number: detail.number,
        year: detail.year ?? new Date().getFullYear(),
        title: detail.title || fallbackTitle,
        about: detail.about,
        enacted_date: detail.enacted_date,
        ln_info: detail.ln_info,
        tln_info: detail.tln_info,
        status: detail.status as RegulationStatus,
        source_provider: detail.source_provider,
        source_url: detail.source_url,
      };

      let pdfUrl = detail.pdf_url;

      if (downloadPdfToo && detail.pdf_url) {
        const downloaded = await downloadPdf(
          detail.pdf_url,
          deriveFileNameFromUrl(detail.pdf_url),
        );
        pdfUrl = detail.pdf_url;
        onNotify(
          `PDF terunduh: ${downloaded.file_name} (${formatBytes(downloaded.pdf_size_bytes)}).`,
        );

        if (regulationId) {
          const { updateRegulationPdf } = await import("../lib/db");
          await updateRegulationPdf(regulationId, {
            pdf_url: pdfUrl,
            local_pdf_path: downloaded.local_pdf_path,
            pdf_size_bytes: downloaded.pdf_size_bytes,
          });
        } else {
          regulationId = await insertOnlineRegulation({
            ...baseInput,
            pdf_url: pdfUrl,
          });
          const { getDb } = await import("../lib/db");
          const db = await getDb();
          if (db) {
            await db.execute(
              `UPDATE regulations
               SET local_pdf_path = ?, pdf_size_bytes = ?, is_pdf_downloaded = 1
               WHERE id = ?`,
              [downloaded.local_pdf_path, downloaded.pdf_size_bytes, regulationId],
            );
          }
        }
      } else if (existing) {
        await updateRegulationFromOnline(existing.id, { ...baseInput, pdf_url: pdfUrl });
        regulationId = existing.id;
      } else {
        regulationId = await insertOnlineRegulation({ ...baseInput, pdf_url: pdfUrl });
      }

      if (regulationId && detail.relations.length > 0) {
        const linked = await linkOnlineRelationsToLocal(
          regulationId,
          detail.relations.map((rel) => ({
            relation_type: rel.relation_type,
            notes: rel.source_url ?? null,
            target_type: rel.reg_type,
            target_number: rel.number,
            target_year: rel.year,
            target_source_url: rel.source_url,
          })),
        );
        if (linked > 0) {
          onNotify(`${linked} relasi peraturan ditautkan ke koleksi lokal.`);
        }
      }

      onNotify(
        existing
          ? `Status & metadata "${detail.title}" diperbarui dari ${detail.source_provider}.`
          : `"${detail.title}" tersimpan ke koleksi Blaw!.`,
      );
      if (regulationId) onOpenLocalRegulation(regulationId);
      onClose();
    } catch (saveError) {
      const described = describeOnlineError(saveError);
      setError(described);
    } finally {
      setSaving(false);
    }
  };

  const handleOpenInBrowser = () => {
    const url = sourceUrl ?? detail?.source_url;
    if (!url) return;
    void openUrl(url).catch(() =>
      onNotify("Tidak dapat membuka browser default."),
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[86vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            <Globe className="h-4 w-4 shrink-0 text-primary" />
            Pratinjau Peraturan Online
          </DialogTitle>
          <DialogDescription>
            Metadata, status hukum, relasi, dan tautan PDF resmi ditarik langsung
            dari portal JDIH melalui backend Rust aplikasi.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-3 py-8">
            <RefreshCw className="h-4 w-4 animate-spin text-primary" />
            <p className="text-sm text-slate-500">
              Mengambil data detail dari portal JDIH…
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="flex flex-col gap-3 rounded-xl border border-amber-300/60 bg-amber-50/70 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
            <div className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                {error.message}
              </p>
            </div>
            {(error.fallbackUrl ?? sourceUrl) && (
              <Button size="sm" variant="outline" onClick={handleOpenInBrowser}>
                <ExternalLink /> Buka di Browser
              </Button>
            )}
          </div>
        )}

        {!loading && detail && (
          <motion.div
            initial={reduceMotion ? undefined : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={springTransition}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold leading-snug">
                  {detail.title}
                </h3>
                {detail.about && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {detail.about}
                  </p>
                )}
              </div>
              <StatusBadge status={detail.status as RegulationStatus} />
            </div>

            {metaParts.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {metaParts.join(" · ")}
              </p>
            )}

            {checkingLocal && (
              <p className="text-xs text-slate-500">
                Memeriksa apakah peraturan ini sudah ada di koleksi lokal…
              </p>
            )}

            {existing && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300/60 bg-emerald-50/70 p-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <p className="flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-200">
                  <CircleCheck className="h-4 w-4 shrink-0" />
                  Sudah ada di lokal (id #{existing.id}). Anda dapat membuka atau
                  memperbarui statusnya.
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onOpenLocalRegulation(existing.id);
                    onClose();
                  }}
                >
                  Buka
                </Button>
              </div>
            )}

            {detail.relations.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-[0.65rem] font-semibold tracking-wide text-slate-400 uppercase">
                  Relasi hukum terdeteksi ({detail.relations.length})
                </p>
                <ul className="flex flex-col gap-1.5">
                  {detail.relations.slice(0, 8).map((rel, index) => (
                    <li
                      key={`${rel.relation_type}-${index}`}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200/70 bg-card p-2 text-xs dark:border-slate-800 dark:bg-dark-card"
                    >
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">
                        {rel.label || relationLabel(rel.relation_type)}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {rel.title}
                      </span>
                      {rel.source_url && (
                        <button
                          type="button"
                          onClick={() =>
                            void openUrl(rel.source_url as string).catch(
                              () => undefined,
                            )
                          }
                          className="shrink-0 text-[0.65rem] font-medium text-primary hover:underline"
                        >
                          Sumber
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detail.has_judicial_review && (
              <p className="flex items-center gap-2 rounded-lg bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-700 dark:text-violet-300">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                Peraturan ini punya riwayat UJI MATERI (Putusan MK).
              </p>
            )}

            <label className="flex items-start gap-2 rounded-lg border border-slate-200/70 p-3 text-xs dark:border-slate-800">
              <input
                type="checkbox"
                checked={downloadPdfToo}
                disabled={!detail.pdf_url || saving}
                onChange={(event) => setDownloadPdfToo(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
              />
              <span>
                <span className="block font-medium">
                  Sekalian unduh PDF resmi ({detail.pdf_url ? "tersedia" : "tidak ada tautan PDF"})
                </span>
                <span className="mt-0.5 block text-slate-500 dark:text-slate-400">
                  Memakai ulang unduhan Rust streaming dari Sesi 4 — disimpan ke
                  folder PDF Vault, lalu bisa langsung di-parse ke pasal.
                </span>
              </span>
            </label>

            {saving && progress && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-full rounded-full bg-primary ${
                    progress.total_bytes ? "" : "animate-pulse"
                  }`}
                  style={{
                    width: progress.total_bytes
                      ? `${Math.min(100, (progress.received_bytes / progress.total_bytes) * 100)}%`
                      : "40%",
                  }}
                />
              </div>
            )}
          </motion.div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Tutup
          </Button>
          {detail && (
            <Button
              onClick={() => void handleSave()}
              disabled={saving || checkingLocal}
            >
              <Download />
              {saving
                ? downloadPdfToo
                  ? "Mengunduh PDF…"
                  : "Menyimpan…"
                : existing
                  ? "Perbarui Status/Metadata"
                  : "Simpan ke Blaw!"}
            </Button>
          )}
          {!detail && !loading && (
            <Button variant="outline" onClick={handleOpenInBrowser}>
              <ExternalLink /> Buka di Browser
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default OnlineRegulationPreviewDialog;
