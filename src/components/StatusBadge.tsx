// Badge status peraturan/pasal — warna tegas sesuai docs/rules/blaw-ui-motion.md:
// Berlaku (emerald), Diubah Sebagian (amber), Dicabut (rose), Terdampak Putusan MK (violet).

const STATUS_STYLES: Record<string, string> = {
  Berlaku: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  "Diubah Sebagian": "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  Diubah: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  Dicabut: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  "Terdampak Putusan MK": "bg-violet-500/10 text-violet-600 dark:text-violet-400",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        STATUS_STYLES[status] ?? "bg-slate-500/10 text-slate-500"
      }`}
    >
      {status}
    </span>
  );
}
