import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Pencil, Save, Search, Trash2, X } from "lucide-react";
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
  deleteAnnotation,
  getFolderRegulationMap,
  listAllAnnotations,
  listCourseFolders,
  listRegulations,
  updateAnnotation,
  type AnnotationDetail,
  type CourseFolder,
  type DbStatus,
  type Regulation,
} from "../lib/db";
import { HIGHLIGHT_COLORS, getHighlightColor } from "../lib/legal";
import { DbNotice } from "./pages";
import { MarkdownText } from "./MarkdownText";

interface CatatanKuliahPageProps {
  dbStatus: DbStatus;
  onJumpToArticle: (articleId: number) => void;
  onNotify: (message: string) => void;
}

const SELECT_CLASS =
  "h-9 rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card";

const dateFormatter = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function CatatanKuliahPage({
  dbStatus,
  onJumpToArticle,
  onNotify,
}: CatatanKuliahPageProps) {
  const [annotations, setAnnotations] = useState<AnnotationDetail[] | null>(null);
  const [regulations, setRegulations] = useState<Regulation[]>([]);
  const [folders, setFolders] = useState<CourseFolder[]>([]);
  const [folderRegMap, setFolderRegMap] = useState<Record<number, number[]>>({});

  const [search, setSearch] = useState("");
  const [colorFilter, setColorFilter] = useState("semua");
  const [regulationFilter, setRegulationFilter] = useState("semua");
  const [folderFilter, setFolderFilter] = useState("semua");

  const [editing, setEditing] = useState<AnnotationDetail | null>(null);
  const [editColor, setEditColor] = useState("yellow");
  const [editQuote, setEditQuote] = useState("");
  const [editNote, setEditNote] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AnnotationDetail | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [allAnns, regs, flds, map] = await Promise.all([
        listAllAnnotations(),
        listRegulations(),
        listCourseFolders(),
        getFolderRegulationMap(),
      ]);
      setAnnotations(allAnns);
      setRegulations(regs);
      setFolders(flds);
      setFolderRegMap(map);
    } catch {
      setAnnotations([]);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void loadData();
  }, [dbStatus, loadData]);

  const filtered = useMemo(() => {
    if (!annotations) return null;
    const q = search.trim().toLowerCase();
    const allowedRegs =
      folderFilter === "semua"
        ? null
        : new Set(folderRegMap[Number(folderFilter)] ?? []);

    return annotations.filter((item) => {
      if (colorFilter !== "semua" && (item.color ?? "yellow") !== colorFilter) {
        return false;
      }
      if (
        regulationFilter !== "semua" &&
        item.regulation_id !== Number(regulationFilter)
      ) {
        return false;
      }
      if (allowedRegs && !allowedRegs.has(item.regulation_id)) {
        return false;
      }
      if (q) {
        const hay = [
          item.quote ?? "",
          item.note ?? "",
          item.article_number,
          item.regulation_title,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [annotations, search, colorFilter, regulationFilter, folderFilter, folderRegMap]);

  if (dbStatus !== "ready") return <DbNotice dbStatus={dbStatus} />;

  const startEdit = (item: AnnotationDetail) => {
    setEditing(item);
    setEditColor(item.color ?? "yellow");
    setEditQuote(item.quote ?? "");
    setEditNote(item.note ?? "");
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    if (!editQuote.trim() && !editNote.trim()) {
      onNotify("Isi kutipan highlight atau catatan terlebih dahulu.");
      return;
    }
    try {
      await updateAnnotation(editing.id, {
        color: editColor,
        quote: editQuote.trim() || null,
        note: editNote.trim() || null,
      });
      setEditing(null);
      onNotify("Catatan berhasil diperbarui.");
      void loadData();
    } catch (error) {
      onNotify(`Gagal memperbarui catatan: ${String(error)}`);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteAnnotation(deleteTarget.id);
      setDeleteTarget(null);
      onNotify("Catatan dihapus.");
      void loadData();
    } catch (error) {
      onNotify(`Gagal menghapus catatan: ${String(error)}`);
    }
  };

  const filtersActive =
    search.trim() !== "" ||
    colorFilter !== "semua" ||
    regulationFilter !== "semua" ||
    folderFilter !== "semua";

  return (
    <div className="flex flex-col gap-5 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Catatan Kuliah</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Kumpulan highlight multi-warna dan catatan Markdown dari seluruh
          peraturan yang sedang dipelajari.
        </p>
      </header>

      {/* Filter & pencarian */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-[14rem] flex-1 max-w-sm">
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari isi catatan, kutipan, atau pasal…"
            aria-label="Cari catatan kuliah"
            className="h-9 w-full rounded-lg border border-input bg-card pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card"
          />
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Warna highlight
          <select
            value={colorFilter}
            onChange={(event) => setColorFilter(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="semua">Semua warna</option>
            {HIGHLIGHT_COLORS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Peraturan
          <select
            value={regulationFilter}
            onChange={(event) => setRegulationFilter(event.target.value)}
            className={`${SELECT_CLASS} max-w-[16rem]`}
          >
            <option value="semua">Semua peraturan</option>
            {regulations.map((reg) => (
              <option key={reg.id} value={reg.id}>
                {reg.title}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Folder mata kuliah
          <select
            value={folderFilter}
            onChange={(event) => setFolderFilter(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="semua">Semua folder</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        </label>

        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setColorFilter("semua");
              setRegulationFilter("semua");
              setFolderFilter("semua");
            }}
            className="h-9 rounded-lg px-2 text-xs font-medium text-primary hover:underline"
          >
            Reset filter
          </button>
        )}
      </div>

      {/* Daftar catatan */}
      {filtered === null ? (
        <p className="text-sm text-slate-500">Memuat catatan kuliah…</p>
      ) : filtered.length === 0 ? (
        <div className="max-w-2xl rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
          {filtersActive
            ? "Tidak ada catatan yang cocok dengan filter saat ini."
            : "Belum ada catatan kuliah. Buka peraturan di Perpustakaan UU, lalu sorot pasal atau buka tab Catatan pada Split-View."}
        </div>
      ) : (
        <div className="grid max-w-4xl gap-3">
          {filtered.map((item) => {
            const swatch = getHighlightColor(item.color);
            return (
              <article
                key={item.id}
                className={`rounded-2xl border border-slate-200/70 border-l-4 p-4 shadow-sm dark:border-slate-800 ${swatch.cardTintClass}`}
              >
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        {item.article_number}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[0.65rem] font-semibold ${swatch.badgeClass}`}
                      >
                        {swatch.label}
                      </span>
                    </div>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {item.regulation_title}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => onJumpToArticle(item.article_id)}
                    >
                      <ArrowUpRight /> Buka Pasal
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => startEdit(item)}
                      title="Edit catatan"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      onClick={() => setDeleteTarget(item)}
                      title="Hapus catatan"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>

                {item.quote && (
                  <blockquote className="mb-2 border-l-2 border-slate-400/50 pl-3 text-xs italic leading-relaxed text-slate-600 dark:text-slate-300">
                    &ldquo;{item.quote}&rdquo;
                  </blockquote>
                )}
                {item.note && (
                  <MarkdownText
                    content={item.note}
                    className="text-sm text-slate-700 dark:text-slate-200"
                  />
                )}
                <p className="mt-2 text-[0.65rem] text-slate-400">
                  {dateFormatter.format(new Date(item.created_at.replace(" ", "T")))}
                </p>
              </article>
            );
          })}
        </div>
      )}

      {/* Dialog edit catatan */}
      <Dialog open={editing !== null} onOpenChange={(next) => !next && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Catatan Kuliah</DialogTitle>
            <DialogDescription>
              {editing ? `${editing.article_number} — ${editing.regulation_title}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500">Warna:</span>
              {HIGHLIGHT_COLORS.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  onClick={() => setEditColor(swatch.id)}
                  className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
                    editColor === swatch.id
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-slate-200 text-slate-500 dark:border-slate-700"
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-full ${swatch.swatchClass}`} />
                  {swatch.label}
                </button>
              ))}
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Kutipan highlight
              <input
                value={editQuote}
                onChange={(event) => setEditQuote(event.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Catatan Markdown
              <textarea
                value={editNote}
                onChange={(event) => setEditNote(event.target.value)}
                rows={5}
                className="rounded-lg border border-input bg-background p-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              <X /> Batal
            </Button>
            <Button onClick={() => void handleSaveEdit()}>
              <Save /> Simpan perubahan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog konfirmasi hapus */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(next) => !next && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Hapus catatan?</DialogTitle>
            <DialogDescription>
              Highlight dan catatan untuk{" "}
              <span className="font-medium">{deleteTarget?.article_number}</span>{" "}
              akan dihapus permanen.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()}>
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
