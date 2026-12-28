import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  Calendar,
  Eye,
  Gavel,
  Pencil,
  Plus,
  Save,
  Scale,
  Search,
  Trash2,
  X,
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
  createDecision,
  deleteDecisionSafe,
  listArticles,
  listDecisionLinks,
  listDecisions,
  listRegulations,
  searchDecisionsFts,
  updateDecision,
  type Article,
  type DbStatus,
  type Decision,
  type DecisionArticleLink,
  type DecisionInput,
  type DecisionLinkInput,
  type DecisionWithLinks,
  type Regulation,
  type Selection,
} from "../lib/db";
import { formatTanggal } from "../lib/legal-graph";
import { DbNotice } from "./pages";
import {
  DECISION_COURT_OPTIONS,
  DecisionCourtBadge,
} from "./DecisionCourtBadge";
import { DecisionSummaryDialog } from "./DecisionSummaryDialog";

interface BankPutusanPageProps {
  dbStatus: DbStatus;
  selection: Selection | null;
  onClearSelection: () => void;
  onOpenRegulation: (regulationId: number) => void;
  onJumpToArticle: (articleId: number) => void;
  onNotify: (message: string) => void;
}

interface DecisionFormState {
  case_number: string;
  court: string;
  year: string;
  decision_date: string;
  parties: string;
  title: string;
  short_facts: string;
  ratio_decidendi: string;
  ruling: string;
  pdf_url: string;
  tags: string;
}

interface LinkDraft {
  regulation_id: number | "";
  article_id: number | "";
  notes: string;
}

const EMPTY_FORM: DecisionFormState = {
  case_number: "",
  court: "MK",
  year: "",
  decision_date: "",
  parties: "",
  title: "",
  short_facts: "",
  ratio_decidendi: "",
  ruling: "",
  pdf_url: "",
  tags: "",
};

const FIELD_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const TEXTAREA_CLASS =
  "w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export default function BankPutusanPage({
  dbStatus,
  selection,
  onClearSelection,
  onOpenRegulation,
  onJumpToArticle,
  onNotify,
}: BankPutusanPageProps) {
  const reduceMotion = useReducedMotion();
  const springTransition = reduceMotion
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32 } as const);

  const [decisions, setDecisions] = useState<Decision[] | null>(null);
  const [searchResults, setSearchResults] = useState<Decision[] | null>(null);
  const [links, setLinks] = useState<DecisionArticleLink[]>([]);
  const [regulations, setRegulations] = useState<Regulation[]>([]);
  const [articlesByReg, setArticlesByReg] = useState<Record<number, Article[]>>(
    {},
  );

  const [search, setSearch] = useState("");
  const [courtFilter, setCourtFilter] = useState("semua");
  const [yearFilter, setYearFilter] = useState("semua");

  const [detailDecisions, setDetailDecisions] = useState<DecisionWithLinks[] | null>(
    null,
  );
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [initialDetailId, setInitialDetailId] = useState<number | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<DecisionFormState>(EMPTY_FORM);
  const [linkDrafts, setLinkDrafts] = useState<LinkDraft[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Decision | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [decs, allLinks, regs] = await Promise.all([
        listDecisions(),
        listDecisionLinks(),
        listRegulations(),
      ]);
      setDecisions(decs);
      setLinks(allLinks);
      setRegulations(regs);
      const entries = await Promise.all(
        regs.map(async (reg) => [reg.id, await listArticles(reg.id)] as const),
      );
      setArticlesByReg(Object.fromEntries(entries));
    } catch {
      setDecisions([]);
    }
  }, []);

  useEffect(() => {
    if (dbStatus !== "ready") return;
    void loadAll();
  }, [dbStatus, loadAll]);

  // Pencarian instan ke decisions_fts (debounce 150 ms).
  useEffect(() => {
    if (dbStatus !== "ready") return;
    const q = search.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const found = await searchDecisionsFts(q);
      if (!cancelled) setSearchResults(found);
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, dbStatus]);

  const linksByDecision = useMemo(() => {
    const map = new Map<number, DecisionArticleLink[]>();
    for (const link of links) {
      const list = map.get(link.decision_id) ?? [];
      list.push(link);
      map.set(link.decision_id, list);
    }
    return map;
  }, [links]);

  const years = useMemo(() => {
    const set = new Set<number>();
    for (const decision of decisions ?? []) {
      if (typeof decision.year === "number") set.add(decision.year);
    }
    return [...set].sort((a, b) => b - a);
  }, [decisions]);

  const visible = useMemo(() => {
    const base = searchResults ?? decisions ?? [];
    return base.filter((decision) => {
      if (courtFilter !== "semua" && decision.court !== courtFilter) return false;
      if (yearFilter !== "semua" && String(decision.year ?? "") !== yearFilter) {
        return false;
      }
      return true;
    });
  }, [searchResults, decisions, courtFilter, yearFilter]);

  const openSummary = useCallback(
    (items: DecisionWithLinks[], focusId: number | null = null) => {
      setDetailDecisions(items);
      setInitialDetailId(focusId ?? items[0]?.id ?? null);
      setSummaryOpen(true);
    },
    [],
  );

  // Lompat ke putusan tertentu dari Command Palette.
  useEffect(() => {
    if (selection?.kind !== "decision" || !decisions) return;
    const found = decisions.find((decision) => decision.id === selection.id);
    if (found) {
      openSummary(
        [{ ...found, links: linksByDecision.get(found.id) ?? [] }],
        found.id,
      );
    }
  }, [selection, decisions, linksByDecision, openSummary]);

  if (dbStatus !== "ready") return <DbNotice dbStatus={dbStatus} />;

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setLinkDrafts([]);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (decision: Decision) => {
    setEditingId(decision.id);
    setForm({
      case_number: decision.case_number,
      court: decision.court,
      year: decision.year !== null ? String(decision.year) : "",
      decision_date: decision.decision_date ?? "",
      parties: decision.parties ?? "",
      title: decision.title,
      short_facts: decision.short_facts ?? "",
      ratio_decidendi: decision.ratio_decidendi ?? "",
      ruling: decision.ruling ?? "",
      pdf_url: decision.pdf_url ?? "",
      tags: decision.tags ?? "",
    });
    const existingLinks = linksByDecision.get(decision.id) ?? [];
    setLinkDrafts(
      existingLinks.map((link) => ({
        regulation_id: link.regulation_id,
        article_id: link.article_id ?? "",
        notes: link.notes ?? "",
      })),
    );
    setFormError(null);
    setFormOpen(true);
  };

  const updateForm = (patch: Partial<DecisionFormState>) =>
    setForm((prev) => ({ ...prev, ...patch }));

  const addLinkDraft = () =>
    setLinkDrafts((prev) => [
      ...prev,
      { regulation_id: "", article_id: "", notes: "" },
    ]);

  const updateLinkDraft = (index: number, patch: Partial<LinkDraft>) =>
    setLinkDrafts((prev) =>
      prev.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  const removeLinkDraft = (index: number) =>
    setLinkDrafts((prev) => prev.filter((_, i) => i !== index));

  const handleSave = async () => {
    if (!form.case_number.trim()) {
      setFormError("Nomor perkara wajib diisi.");
      return;
    }
    if (!form.title.trim()) {
      setFormError("Judul putusan wajib diisi.");
      return;
    }
    let year: number | null = null;
    if (form.year.trim()) {
      const parsed = Number(form.year);
      if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2100) {
        setFormError("Tahun putusan tidak valid (contoh: 2024).");
        return;
      }
      year = parsed;
    }

    const inputLinks: DecisionLinkInput[] = linkDrafts
      .filter((draft) => draft.regulation_id !== "")
      .map((draft) => ({
        regulation_id: Number(draft.regulation_id),
        article_id:
          draft.article_id === "" ? null : Number(draft.article_id),
        notes: draft.notes.trim() || null,
      }));

    const input: DecisionInput = {
      case_number: form.case_number,
      court: form.court,
      year,
      decision_date: form.decision_date || null,
      parties: form.parties || null,
      title: form.title,
      short_facts: form.short_facts || null,
      ratio_decidendi: form.ratio_decidendi || null,
      ruling: form.ruling || null,
      pdf_url: form.pdf_url || null,
      tags: form.tags || null,
      links: inputLinks,
    };

    setSaving(true);
    setFormError(null);
    try {
      if (editingId !== null) {
        await updateDecision(editingId, input);
        onNotify(`Putusan "${form.case_number.trim()}" diperbarui.`);
      } else {
        await createDecision(input);
        onNotify(`Putusan "${form.case_number.trim()}" ditambahkan ke Bank Putusan.`);
      }
      setFormOpen(false);
      await loadAll();
    } catch (error) {
      setFormError(`Gagal menyimpan putusan: ${String(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDecisionSafe(deleteTarget.id);
      onNotify(`Putusan "${deleteTarget.case_number}" dihapus.`);
      setDeleteTarget(null);
      await loadAll();
    } catch (error) {
      onNotify(`Gagal menghapus putusan: ${String(error)}`);
    } finally {
      setDeleting(false);
    }
  };

  const filtersActive =
    search.trim() !== "" || courtFilter !== "semua" || yearFilter !== "semua";

  return (
    <div className="flex flex-col gap-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Scale className="h-6 w-6 text-primary" />
            Bank Putusan &amp; Yurisprudensi
          </h1>
          <p className="max-w-2xl text-sm text-slate-500 dark:text-slate-400">
            Simpan putusan MK/MA/PT/PN lengkap dengan fakta singkat,{" "}
            <em>ratio decidendi</em>, amar putusan, dan tautan ke peraturan/pasal
            agar mudah dipelajari lintas mata kuliah.
          </p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus /> Tambah Putusan
        </Button>
      </header>

      {/* Filter & pencarian */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-[14rem] max-w-sm flex-1">
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nomor perkara, pihak, ratio decidendi…"
            aria-label="Cari putusan"
            className="h-9 w-full rounded-lg border border-input bg-card pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card"
          />
        </div>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Pengadilan
          <select
            value={courtFilter}
            onChange={(event) => setCourtFilter(event.target.value)}
            className="h-9 rounded-lg border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card"
          >
            <option value="semua">Semua pengadilan</option>
            {DECISION_COURT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
          Tahun
          <select
            value={yearFilter}
            onChange={(event) => setYearFilter(event.target.value)}
            className="h-9 rounded-lg border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-dark-card"
          >
            <option value="semua">Semua tahun</option>
            {years.map((year) => (
              <option key={year} value={String(year)}>
                {year}
              </option>
            ))}
          </select>
        </label>
        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setCourtFilter("semua");
              setYearFilter("semua");
            }}
            className="h-9 rounded-lg px-2 text-xs font-medium text-primary hover:underline"
          >
            Reset filter
          </button>
        )}
      </div>

      {/* Daftar putusan */}
      {decisions === null ? (
        <p className="text-sm text-slate-500">Memuat bank putusan…</p>
      ) : visible.length === 0 ? (
        <div className="max-w-2xl rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
          {filtersActive
            ? "Tidak ada putusan yang cocok dengan filter saat ini."
            : 'Belum ada putusan tersimpan. Klik "Tambah Putusan" untuk mulai membangun bank yurisprudensi pribadi.'}
        </div>
      ) : (
        <div className="grid max-w-4xl gap-3">
          {visible.map((decision) => {
            const decisionLinks = linksByDecision.get(decision.id) ?? [];
            const tags = (decision.tags ?? "")
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean);
            return (
              <motion.article
                key={decision.id}
                layout={!reduceMotion}
                initial={reduceMotion ? undefined : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={springTransition}
                className="rounded-2xl border border-slate-200/70 bg-card p-4 shadow-sm transition-colors hover:border-primary/40 dark:border-slate-800 dark:bg-dark-card dark:hover:border-primary/50"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <DecisionCourtBadge court={decision.court} />
                      <span className="text-xs font-semibold">
                        {decision.case_number}
                      </span>
                      {decision.year && (
                        <span className="flex items-center gap-1 text-[0.68rem] text-slate-400">
                          <Calendar className="h-3 w-3" /> {decision.year}
                        </span>
                      )}
                      {decision.decision_date && (
                        <span className="text-[0.68rem] text-slate-400">
                          · {formatTanggal(decision.decision_date)}
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm font-semibold leading-snug">
                      {decision.title}
                    </h2>
                    {decision.parties && (
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {decision.parties}
                      </p>
                    )}
                    {decision.ratio_decidendi && (
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        <span className="font-medium text-primary">Ratio: </span>
                        {decision.ratio_decidendi}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-1">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        openSummary(
                          [{ ...decision, links: decisionLinks }],
                          decision.id,
                        )
                      }
                    >
                      <Eye /> Ringkasan
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => openEdit(decision)}
                      title="Edit putusan"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setDeleteTarget(decision)}
                      title="Hapus putusan"
                      className="hover:text-rose-500"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>

                {(tags.length > 0 || decisionLinks.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                    {decisionLinks.map((link) => (
                      <button
                        key={link.id}
                        type="button"
                        onClick={() => {
                          if (link.article_id) onJumpToArticle(link.article_id);
                          else onOpenRegulation(link.regulation_id);
                        }}
                        className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.65rem] font-medium text-primary transition-colors hover:bg-primary/20"
                        title={link.regulation_title}
                      >
                        {link.regulation_type} {link.regulation_number}/{link.regulation_year}
                        {link.article_number ? ` · ${link.article_number}` : ""}
                      </button>
                    ))}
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
              </motion.article>
            );
          })}
        </div>
      )}

      {/* Ringkasan Ratio Decidendi & Amar Putusan */}
      <DecisionSummaryDialog
        open={summaryOpen && detailDecisions !== null}
        decisions={detailDecisions ?? []}
        initialDecisionId={initialDetailId}
        onClose={() => {
          setSummaryOpen(false);
          setDetailDecisions(null);
          if (selection?.kind === "decision") onClearSelection();
        }}
        onOpenRegulation={(id) => {
          setSummaryOpen(false);
          setDetailDecisions(null);
          onOpenRegulation(id);
        }}
        onOpenArticle={(id) => {
          setSummaryOpen(false);
          setDetailDecisions(null);
          onJumpToArticle(id);
        }}
      />

      {/* Dialog tambah / edit putusan */}
      <Dialog
        open={formOpen}
        onOpenChange={(next) => !next && !saving && setFormOpen(false)}
      >
        <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Gavel className="h-4 w-4 text-primary" />
              {editingId !== null ? "Edit Putusan" : "Tambah Putusan Baru"}
            </DialogTitle>
            <DialogDescription>
              Catat identitas putusan, fakta singkat, ratio decidendi, amar
              putusan, dan tautkan ke peraturan/pasal di koleksi Blaw!.
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Nomor perkara *
                <input
                  value={form.case_number}
                  onChange={(event) => updateForm({ case_number: event.target.value })}
                  placeholder="mis. 20/PUU-XIV/2016"
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Pengadilan
                <select
                  value={form.court}
                  onChange={(event) => updateForm({ court: event.target.value })}
                  className={FIELD_CLASS}
                >
                  {DECISION_COURT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Tahun
                <input
                  value={form.year}
                  onChange={(event) => updateForm({ year: event.target.value })}
                  inputMode="numeric"
                  placeholder="2016"
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Tanggal putusan
                <input
                  type="date"
                  value={form.decision_date}
                  onChange={(event) =>
                    updateForm({ decision_date: event.target.value })
                  }
                  className={FIELD_CLASS}
                />
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Judul putusan *
              <input
                value={form.title}
                onChange={(event) => updateForm({ title: event.target.value })}
                placeholder="Ringkasan pokok perkara / judul putusan"
                className={FIELD_CLASS}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Pihak / Pemohon / Terdakwa
              <input
                value={form.parties}
                onChange={(event) => updateForm({ parties: event.target.value })}
                placeholder="mis. Pemohon: … / Terdakwa: …"
                className={FIELD_CLASS}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Fakta singkat / pokok perkara
              <textarea
                value={form.short_facts}
                onChange={(event) => updateForm({ short_facts: event.target.value })}
                rows={2}
                className={TEXTAREA_CLASS}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Ratio decidendi (pertimbangan hukum)
              <textarea
                value={form.ratio_decidendi}
                onChange={(event) =>
                  updateForm({ ratio_decidendi: event.target.value })
                }
                rows={4}
                placeholder="Alasan hukum utama yang menjadi dasar putusan…"
                className={TEXTAREA_CLASS}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
              Amar putusan
              <textarea
                value={form.ruling}
                onChange={(event) => updateForm({ ruling: event.target.value })}
                rows={3}
                placeholder="mis. Mengabulkan permohonan Pemohon untuk sebagian…"
                className={TEXTAREA_CLASS}
              />
            </label>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                URL PDF (opsional)
                <input
                  value={form.pdf_url}
                  onChange={(event) => updateForm({ pdf_url: event.target.value })}
                  placeholder="https://…"
                  className={FIELD_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                Tag (pisahkan dengan koma)
                <input
                  value={form.tags}
                  onChange={(event) => updateForm({ tags: event.target.value })}
                  placeholder="mis. UU ITE, Uji Materi"
                  className={FIELD_CLASS}
                />
              </label>
            </div>

            {/* Penautan ke peraturan / pasal */}
            <div className="rounded-xl border border-slate-200/70 p-3 dark:border-slate-800">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold">Tautan ke Peraturan / Pasal</p>
                <Button size="xs" variant="outline" onClick={addLinkDraft}>
                  <Plus /> Tambah tautan
                </Button>
              </div>
              {linkDrafts.length === 0 ? (
                <p className="text-[0.68rem] text-slate-500">
                  Belum ada tautan. Putusan tetap bisa disimpan tanpa tautan,
                  atau tambahkan tautan agar badge &ldquo;putusan terkait&rdquo;
                  muncul di pasal.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {linkDrafts.map((draft, index) => {
                    const regId =
                      draft.regulation_id === "" ? null : Number(draft.regulation_id);
                    const regArticles = regId ? articlesByReg[regId] ?? [] : [];
                    return (
                      <li
                        key={index}
                        className="flex flex-col gap-1.5 rounded-lg border border-slate-200/70 bg-surface/50 p-2 dark:border-slate-800 dark:bg-dark-surface/50"
                      >
                        <div className="flex flex-wrap gap-1.5">
                          <select
                            value={draft.regulation_id}
                            onChange={(event) =>
                              updateLinkDraft(index, {
                                regulation_id:
                                  event.target.value === ""
                                    ? ""
                                    : Number(event.target.value),
                                article_id: "",
                              })
                            }
                            aria-label="Pilih peraturan"
                            className="h-8 min-w-[10rem] flex-1 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                          >
                            <option value="">— Pilih peraturan —</option>
                            {regulations.map((reg) => (
                              <option key={reg.id} value={reg.id}>
                                {reg.type} {reg.number}/{reg.year} — {reg.title}
                              </option>
                            ))}
                          </select>
                          <select
                            value={draft.article_id}
                            onChange={(event) =>
                              updateLinkDraft(index, {
                                article_id:
                                  event.target.value === ""
                                    ? ""
                                    : Number(event.target.value),
                              })
                            }
                            disabled={draft.regulation_id === ""}
                            aria-label="Pilih pasal (opsional)"
                            className="h-8 min-w-[9rem] rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                          >
                            <option value="">Seluruh peraturan</option>
                            {regArticles.map((article) => (
                              <option key={article.id} value={article.id}>
                                {article.article_number}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="icon-xs"
                            variant="destructive"
                            onClick={() => removeLinkDraft(index)}
                            title="Hapus tautan"
                          >
                            <Trash2 />
                          </Button>
                        </div>
                        <input
                          value={draft.notes}
                          onChange={(event) =>
                            updateLinkDraft(index, { notes: event.target.value })
                          }
                          placeholder="Catatan keterkaitan (opsional)…"
                          className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {formError && (
              <p role="alert" className="text-xs font-medium text-rose-500">
                {formError}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setFormOpen(false)}
              disabled={saving}
            >
              <X /> Batal
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving}>
              <Save /> {saving ? "Menyimpan…" : "Simpan Putusan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog konfirmasi hapus */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(next) => !next && !deleting && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Hapus putusan?</DialogTitle>
            <DialogDescription>
              Putusan <strong>{deleteTarget?.case_number}</strong> beserta tautannya
              ke peraturan/pasal akan dihapus permanen. Peraturan dan pasal tidak
              terpengaruh.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              Batal
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? "Menghapus…" : "Hapus Putusan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
