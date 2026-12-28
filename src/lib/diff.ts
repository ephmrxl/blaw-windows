// Helper diff teks hukum menggunakan diff-match-patch + diff_cleanupSemantic
// (docs/rules/indo-legal-parser.md): perubahan pada rumusan pasal disorot
// sebagai frasa bermakna, bukan sekadar perbedaan tingkat karakter.
import diff_match_patch from "diff-match-patch";

export type DiffOpType = "equal" | "insert" | "delete";

export interface DiffOp {
  type: DiffOpType;
  text: string;
}

/**
 * Menghitung diff semantik antara teks lama dan teks baru pasal.
 * Hasilnya berupa rangkaian operasi equal/insert/delete yang aman untuk
 * rekonstruksi: equal+delete === oldText dan equal+insert === newText.
 */
export function computeSemanticDiff(oldText: string, newText: string): DiffOp[] {
  const dmp = new diff_match_patch();
  // Timeout 0 = tanpa batas waktu, sehingga hasil deterministik.
  dmp.Diff_Timeout = 0;
  const raw = dmp.diff_main(oldText, newText);
  dmp.diff_cleanupSemantic(raw);
  return raw.map(([op, text]) => ({
    type: op === 1 ? "insert" : op === -1 ? "delete" : "equal",
    text,
  }));
}

/**
 * Rekonstruksi teks dari seperangkat DiffOp (dipakai untuk invariant dan
 * pengujian): side "old" mengambil equal+delete, side "new" equal+insert.
 */
export function reconstructText(ops: DiffOp[], side: "old" | "new"): string {
  return ops
    .filter((op) => (side === "old" ? op.type !== "insert" : op.type !== "delete"))
    .map((op) => op.text)
    .join("");
}
