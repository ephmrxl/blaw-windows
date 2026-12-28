import { Scale } from "lucide-react";

export const DECISION_COURT_OPTIONS: { id: string; label: string }[] = [
  { id: "MK", label: "Mahkamah Konstitusi (MK)" },
  { id: "MA", label: "Mahkamah Agung (MA)" },
  { id: "PT", label: "Pengadilan Tinggi (PT)" },
  { id: "PN", label: "Pengadilan Negeri (PN)" },
  { id: "Lainnya", label: "Lainnya" },
];

const COURT_STYLES: Record<string, string> = {
  MK: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  MA: "bg-primary/10 text-primary dark:text-sky-300",
  PT: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  PN: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  Lainnya: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
};

const COURT_FULL_LABELS: Record<string, string> = {
  MK: "Mahkamah Konstitusi",
  MA: "Mahkamah Agung",
  PT: "Pengadilan Tinggi",
  PN: "Pengadilan Negeri",
  Lainnya: "Pengadilan Lainnya",
};

export function courtFullLabel(court: string): string {
  return COURT_FULL_LABELS[court] ?? court;
}

export function DecisionCourtBadge({
  court,
  showFullLabel = false,
}: {
  court: string;
  showFullLabel?: boolean;
}) {
  const style = COURT_STYLES[court] ?? COURT_STYLES.Lainnya;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.65rem] font-semibold ${style}`}
      title={courtFullLabel(court)}
    >
      <Scale className="h-3 w-3" />
      {showFullLabel ? courtFullLabel(court) : court}
    </span>
  );
}
