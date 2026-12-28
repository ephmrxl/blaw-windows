import { useEffect, useState } from "react";
import { Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  createAnnotation,
  deleteAnnotation,
  updateAnnotation,
  type AnnotationDetail,
  type Article,
} from "../lib/db";
import { HIGHLIGHT_COLORS, getHighlightColor } from "../lib/legal";
import { MarkdownText } from "./MarkdownText";

interface NotesPanelProps {
  articles: Article[];
  annotations: AnnotationDetail[];
  focusedArticleId: number | null;
  draftQuote?: string;
  onClearDraftQuote?: () => void;
  onJumpToArticle: (articleId: number) => void;
  onChanged: () => void;
  onNotify: (message: string) => void;
}

const FIELD_CLASS =
  "w-full rounded-lg border border-input bg-background px-2.5 py-2 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function NotesPanel({
  articles,
  annotations,
  focusedArticleId,
  draftQuote = "",
  onClearDraftQuote,
  onJumpToArticle,
  onChanged,
  onNotify,
}: NotesPanelProps) {
  const [articleId, setArticleId] = useState<number | "">(
    focusedArticleId ?? articles[0]?.id ?? "",
  );
  const [color, setColor] = useState("yellow");
  const [quote, setQuote] = useState(draftQuote);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editColor, setEditColor] = useState("yellow");
  const [editQuote, setEditQuote] = useState("");
  const [editNote, setEditNote] = useState("");

  useEffect(() => {
    if (focusedArticleId !== null) setArticleId(focusedArticleId);
  }, [focusedArticleId]);

  useEffect(() => {
    if (draftQuote) setQuote(draftQuote);
  }, [draftQuote]);

  useEffect(() => {
    if (articleId === "" && articles.length > 0) {
      setArticleId(articles[0].id);
    }
  }, [articles, articleId]);

  const handleCreate = async () => {
    if (articleId === "") {
      onNotify("Pilih pasal terlebih dahulu sebelum menyimpan catatan.");
      return;
    }
    if (!quote.trim() && !note.trim()) {
      onNotify("Isi kutipan highlight atau catatan terlebih dahulu.");
      return;
    }
    setSaving(true);
    try {
      await createAnnotation({
        article_id: articleId,
        quote: quote.trim() || null,
        note: note.trim() || null,
        color,
      });
      setQuote("");
      setNote("");
      onClearDraftQuote?.();
      onChanged();
      onNotify("Highlight & catatan kuliah tersimpan.");
    } catch (error) {
      onNotify(`Gagal menyimpan catatan: ${String(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (item: AnnotationDetail) => {
    setEditingId(item.id);
    setEditColor(item.color ?? "yellow");
    setEditQuote(item.quote ?? "");
    setEditNote(item.note ?? "");
  };

  const handleSaveEdit = async (id: number) => {
    if (!editQuote.trim() && !editNote.trim()) {
      onNotify("Kutipan atau catatan tidak boleh keduanya kosong.");
      return;
    }
    try {
      await updateAnnotation(id, {
        quote: editQuote.trim() || null,
        note: editNote.trim() || null,
        color: editColor,
      });
      setEditingId(null);
      onChanged();
      onNotify("Catatan berhasil diperbarui.");
    } catch (error) {
      onNotify(`Gagal memperbarui catatan: ${String(error)}`);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteAnnotation(id);
      if (editingId === id) setEditingId(null);
      onChanged();
      onNotify("Catatan dihapus.");
    } catch (error) {
      onNotify(`Gagal menghapus catatan: ${String(error)}`);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Formulir tambah highlight / catatan */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/70 bg-card p-3 dark:border-slate-800 dark:bg-dark-card">
        <p className="text-xs font-semibold">Tambah Highlight / Catatan</p>
        {articles.length === 0 ? (
          <p className="text-xs text-slate-500">
            Tambahkan atau parse pasal terlebih dahulu untuk membuat catatan.
          </p>
        ) : (
          <>
            <select
              value={articleId}
              onChange={(event) => setArticleId(Number(event.target.value))}
              aria-label="Pilih pasal untuk catatan"
              className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {articles.map((article) => (
                <option key={article.id} value={article.id}>
                  {article.article_number}
                </option>
              ))}
            </select>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[0.68rem] text-slate-500">Warna:</span>
              {HIGHLIGHT_COLORS.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  onClick={() => setColor(swatch.id)}
                  title={swatch.label}
                  aria-label={`Warna ${swatch.label}`}
                  className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.65rem] font-medium transition-all ${
                    color === swatch.id
                      ? "border-primary bg-primary/10 text-primary ring-1 ring-primary/40"
                      : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-slate-700"
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-full ${swatch.swatchClass}`} />
                  {swatch.label}
                </button>
              ))}
            </div>

            <input
              value={quote}
              onChange={(event) => setQuote(event.target.value)}
              placeholder="Kutipan teks yang disorot (opsional — bisa blok teks pasal)"
              className={FIELD_CLASS}
            />

            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              placeholder="Tulis catatan kuliah (mendukung **tebal**, *miring*, - daftar, > kutipan, `kode`)…"
              className={`${FIELD_CLASS} resize-y`}
            />

            <Button size="sm" onClick={() => void handleCreate()} disabled={saving}>
              <Plus /> {saving ? "Menyimpan…" : "Simpan catatan"}
            </Button>
          </>
        )}
      </div>

      {/* Daftar anotasi peraturan ini */}
      <div className="flex flex-col gap-2">
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Catatan pada peraturan ini ({annotations.length})
        </p>

        {annotations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700">
            Belum ada highlight atau catatan kuliah untuk peraturan ini.
          </p>
        ) : (
          annotations.map((item) => {
            const swatch = getHighlightColor(item.color);
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                className={`rounded-xl border border-slate-200/70 border-l-4 p-3 dark:border-slate-800 ${swatch.cardTintClass}`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToArticle(item.article_id)}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {item.article_number}
                  </button>
                  <div className="flex items-center gap-1">
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[0.6rem] font-medium ${swatch.badgeClass}`}
                    >
                      {swatch.label}
                    </span>
                    {!isEditing && (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          title="Ubah catatan"
                          aria-label="Ubah catatan"
                          className="rounded p-1 text-slate-500 hover:bg-white/60 hover:text-slate-800 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          title="Hapus catatan"
                          aria-label="Hapus catatan"
                          className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap gap-1">
                      {HIGHLIGHT_COLORS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => setEditColor(option.id)}
                          className={`h-5 w-5 rounded-full ${option.swatchClass} ${
                            editColor === option.id ? "ring-2 ring-primary ring-offset-1" : ""
                          }`}
                          title={option.label}
                          aria-label={`Pilih warna ${option.label}`}
                        />
                      ))}
                    </div>
                    <input
                      value={editQuote}
                      onChange={(event) => setEditQuote(event.target.value)}
                      placeholder="Kutipan highlight…"
                      className={FIELD_CLASS}
                    />
                    <textarea
                      value={editNote}
                      onChange={(event) => setEditNote(event.target.value)}
                      rows={3}
                      className={`${FIELD_CLASS} resize-y`}
                    />
                    <div className="flex gap-1.5">
                      <Button size="xs" onClick={() => void handleSaveEdit(item.id)}>
                        <Save /> Simpan
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setEditingId(null)}
                      >
                        <X /> Batal
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {item.quote && (
                      <blockquote className="mb-1.5 border-l-2 border-slate-400/50 pl-2 text-xs italic text-slate-600 dark:text-slate-300">
                        &ldquo;{item.quote}&rdquo;
                      </blockquote>
                    )}
                    {item.note && (
                      <MarkdownText
                        content={item.note}
                        className="text-xs text-slate-700 dark:text-slate-200"
                      />
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
