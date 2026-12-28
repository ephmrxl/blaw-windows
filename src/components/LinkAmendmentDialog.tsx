import { useEffect, useState } from "react";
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
  insertAmendment,
  isAmendmentLinked,
  listArticles,
  listRegulations,
  type Article,
  type Regulation,
} from "../lib/db";
import { CHANGE_TYPE_OPTIONS } from "../lib/legal";

interface LinkAmendmentDialogProps {
  /** Pasal lama yang akan ditautkan; `null` berarti dialog tertutup. */
  article: Article | null;
  oldRegulationTitle?: string;
  onClose: () => void;
  onLinked: () => void;
}

const FIELD_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function LinkAmendmentDialog({
  article,
  oldRegulationTitle,
  onClose,
  onLinked,
}: LinkAmendmentDialogProps) {
  const open = article !== null;
  const [regulations, setRegulations] = useState<Regulation[]>([]);
  const [regulationId, setRegulationId] = useState<number | "">("");
  const [articles, setArticles] = useState<Article[]>([]);
  const [newArticleId, setNewArticleId] = useState<number | "">("");
  const [changeType, setChangeType] = useState("diubah");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Reset form + muat daftar peraturan setiap kali dialog dibuka.
  useEffect(() => {
    if (!open) return;
    setRegulationId("");
    setArticles([]);
    setNewArticleId("");
    setChangeType("diubah");
    setSummary("");
    setError(null);
    let cancelled = false;
    listRegulations()
      .then((rows) => {
        if (!cancelled) setRegulations(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, article?.id]);

  // Muat pasal peraturan pengubah yang dipilih.
  useEffect(() => {
    if (regulationId === "" || !article) {
      setArticles([]);
      return;
    }
    let cancelled = false;
    listArticles(regulationId)
      .then((rows) => {
        if (!cancelled) setArticles(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [regulationId, article]);

  const handleSave = async () => {
    if (!article) return;
    setError(null);

    if (regulationId === "" || newArticleId === "") {
      setError("Pilih peraturan pengubah dan pasal baru terlebih dahulu.");
      return;
    }
    if (Number(newArticleId) === article.id) {
      setError("Pasal tidak bisa ditautkan ke dirinya sendiri.");
      return;
    }
    const selectedNew = articles.find((item) => item.id === newArticleId);
    if (
      selectedNew &&
      selectedNew.regulation_id === article.regulation_id
    ) {
      setError(
        "Pasal baru harus berasal dari peraturan yang berbeda — pasal tidak bisa ditautkan ke peraturan yang sama.",
      );
      return;
    }
    if (await isAmendmentLinked(article.id, Number(newArticleId))) {
      setError("Pasangan pasal ini sudah pernah ditautkan.");
      return;
    }

    setSaving(true);
    try {
      await insertAmendment({
        old_article_id: article.id,
        new_article_id: Number(newArticleId),
        amending_regulation_id: Number(regulationId),
        change_type: changeType,
        summary: summary.trim() || null,
      });
      onLinked();
      onClose();
    } catch (saveError) {
      setError(`Gagal menyimpan tautan perubahan: ${String(saveError)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Tautkan Perubahan</DialogTitle>
          <DialogDescription>
            {article
              ? `Hubungkan ${article.article_number}${
                  oldRegulationTitle ? ` (${oldRegulationTitle})` : ""
                } dengan pasal pengganti dari peraturan lain. Tautan ini dipakai Legal Diff Viewer dan pelacakan status pasal.`
              : undefined}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Peraturan pengubah
            </span>
            <select
              value={regulationId}
              onChange={(event) => {
                setRegulationId(
                  event.target.value === "" ? "" : Number(event.target.value),
                );
                setNewArticleId("");
              }}
              className={FIELD_CLASS}
            >
              <option value="">— Pilih peraturan —</option>
              {regulations.map((regulation) => (
                <option key={regulation.id} value={regulation.id}>
                  {regulation.title}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Pasal baru (pengganti)
            </span>
            <select
              value={newArticleId}
              onChange={(event) => {
                setNewArticleId(
                  event.target.value === "" ? "" : Number(event.target.value),
                );
              }}
              disabled={regulationId === ""}
              className={FIELD_CLASS}
            >
              <option value="">— Pilih pasal —</option>
              {articles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.article_number}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Jenis perubahan
            </span>
            <select
              value={changeType}
              onChange={(event) => setChangeType(event.target.value)}
              className={FIELD_CLASS}
            >
              {CHANGE_TYPE_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Ringkasan perubahan (opsional)
            </span>
            <textarea
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              rows={3}
              placeholder="Contoh: rumusan muatan penghinaan diperjelas…"
              className="w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-500">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "Menyimpan…" : "Simpan tautan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
