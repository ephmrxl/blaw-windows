// Wrapper command Rust Backup & Restore `.zip` (lihat src-tauri/src/backup.rs).
import { invoke } from "@tauri-apps/api/core";
import { getDb } from "./db";

export interface BackupExportInfo {
  destination_path: string;
  file_size_bytes: number;
  includes_pdfs: boolean;
  db_size_bytes: number;
  pdf_count: number;
  pdf_total_bytes: number;
  created_at_unix: number;
}

export interface BackupInspectInfo {
  backup_filename: string;
  zip_size_bytes: number;
  has_db: boolean;
  has_manifest: boolean;
  includes_pdfs: boolean;
  pdf_count: number;
  pdf_total_bytes: number;
  db_size_bytes: number;
  created_at_unix: number | null;
  db_schema_version: number | null;
  app: string | null;
}

export interface RestoreStageInfo {
  staged: boolean;
  pending_dir: string;
  includes_pdfs: boolean;
  pdf_count: number;
  db_size_bytes: number;
  message: string;
}

/**
 * Checkpoint WAL SQLite sebelum menyalin blaw.db agar seluruh data terbaru
 * sudah berada di file utama (bukan masih di blaw.db-wal).
 */
export async function checkpointDatabase(): Promise<void> {
  const db = await getDb();
  if (!db) {
    throw new Error(
      "Database lokal belum siap. Buka aplikasi melalui Tauri dan tunggu database selesai dimuat.",
    );
  }
  // Gunakan select (bukan execute) karena PRAGMA wal_checkpoint mengembalikan
  // baris (busy, log, checkpointed).
  const rows = await db.select<{ busy?: number }[]>(
    "PRAGMA wal_checkpoint(TRUNCATE);",
  );
  if (rows[0] && typeof rows[0].busy === "number" && rows[0].busy !== 0) {
    throw new Error(
      "Database masih sibuk saat checkpoint WAL. Tutup proses yang memakai database lalu coba lagi.",
    );
  }
}

export async function exportBackupZip(
  destinationPath: string,
  includePdfs: boolean,
): Promise<BackupExportInfo> {
  await checkpointDatabase();
  return invoke<BackupExportInfo>("export_backup_zip", {
    destinationPath,
    includePdfs,
  });
}

export async function inspectBackupZip(
  zipPath: string,
): Promise<BackupInspectInfo> {
  return invoke<BackupInspectInfo>("inspect_backup_zip", { zipPath });
}

export async function stageRestoreBackupZip(
  zipPath: string,
): Promise<RestoreStageInfo> {
  return invoke<RestoreStageInfo>("stage_restore_backup_zip", { zipPath });
}
