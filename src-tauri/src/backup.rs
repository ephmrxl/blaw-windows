// Backup & Restore `.zip` untuk Blaw! (logika murni berbasis path agar mudah diuji).
//
// Keamanan:
// - Semua entri arsip divalidasi terhadap Zip Slip (path absolut, `..`, drive letter,
//   ADS `:`, dan hanya entri `blaw.db`, `manifest.json`, serta `pdfs/...` yang diizinkan).
// - Restore tidak pernah menimpa `blaw.db` aktif saat masih terkunci; data diekstrak ke
//   `<storage_root>/restore-pending/` lalu diterapkan pada startup berikutnya
//   (`apply_pending_restore_in`), setelah backup pengaman ke `pre-restore-backup/`.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const BACKUP_APP_NAME: &str = "Blaw!";
pub const BACKUP_FORMAT_VERSION: u32 = 1;
pub const DB_SCHEMA_VERSION: u32 = 9;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub app: String,
    pub backup_format_version: u32,
    pub db_schema_version: u32,
    pub created_at_unix: u64,
    pub includes_pdfs: bool,
    pub db_size_bytes: u64,
    pub pdf_count: usize,
    pub pdf_total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupExportInfo {
    pub destination_path: String,
    pub file_size_bytes: u64,
    pub includes_pdfs: bool,
    pub db_size_bytes: u64,
    pub pdf_count: usize,
    pub pdf_total_bytes: u64,
    pub created_at_unix: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupInspectInfo {
    pub backup_filename: String,
    pub zip_size_bytes: u64,
    pub has_db: bool,
    pub has_manifest: bool,
    pub includes_pdfs: bool,
    pub pdf_count: usize,
    pub pdf_total_bytes: u64,
    pub db_size_bytes: u64,
    pub created_at_unix: Option<u64>,
    pub db_schema_version: Option<u32>,
    pub app: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RestoreStageInfo {
    pub staged: bool,
    pub pending_dir: String,
    pub includes_pdfs: bool,
    pub pdf_count: usize,
    pub db_size_bytes: u64,
    pub message: String,
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Validasi nama entri zip agar bebas Zip Slip. Hanya mengizinkan:
/// `blaw.db`, `manifest.json`, dan file di bawah `pdfs/` tanpa `..`, path
/// absolut, drive letter, atau karakter `:` (ADS Windows).
pub fn is_safe_zip_entry(name: &str) -> bool {
    if name.is_empty() || name.contains('\0') || name.contains(':') {
        return false;
    }
    if name.starts_with('/') || name.starts_with('\\') {
        return false;
    }
    let normalized = name.replace('\\', "/");
    if normalized.starts_with('/') {
        return false;
    }
    let is_dir_entry = normalized.ends_with('/');
    let trimmed = normalized.trim_end_matches('/');
    if trimmed.is_empty() {
        return false;
    }
    for part in trimmed.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return false;
        }
    }
    if trimmed == "blaw.db" || trimmed == "manifest.json" {
        return !is_dir_entry;
    }
    if trimmed == "pdfs" {
        // Entri direktori `pdfs/` dari alat zip lain boleh, tetapi tidak diekstrak.
        return is_dir_entry;
    }
    if let Some(rest) = trimmed.strip_prefix("pdfs/") {
        return !rest.is_empty() && !is_dir_entry;
    }
    false
}

/// Mengumpulkan file PDF (rekursif) di bawah `pdfs/` beserta path relatif zip.
fn collect_pdf_files(
    dir: &Path,
    prefix: &str,
    out: &mut Vec<(PathBuf, String, u64)>,
) -> Result<(), String> {
    if !dir.is_dir() {
        return Ok(());
    }
    let entries = fs::read_dir(dir)
        .map_err(|err| format!("Gagal membaca folder {}: {err}", dir.display()))?;
    let mut items: Vec<_> = entries
        .filter_map(|entry| entry.ok())
        .collect();
    items.sort_by_key(|entry| entry.file_name());

    for entry in items {
        let path = entry.path();
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.contains('/') || name.contains('\\') || name.contains('\0') {
            continue;
        }
        let rel = format!("{prefix}/{name}");
        if meta.is_dir() {
            collect_pdf_files(&path, &rel, out)?;
        } else if meta.is_file() {
            out.push((path, rel, meta.len()));
        }
    }
    Ok(())
}

fn zip_err(err: zip::result::ZipError) -> String {
    format!("Kesalahan arsip ZIP: {err}")
}

/// Membuat arsip backup `.zip` secara atomik (tulis ke file `.tmp` di folder
/// tujuan, lalu rename setelah selesai).
pub fn export_backup_zip_to(
    data_dir: &Path,
    destination: &Path,
    include_pdfs: bool,
) -> Result<BackupExportInfo, String> {
    let db_path = data_dir.join("blaw.db");
    if !db_path.is_file() {
        return Err(
            "Database blaw.db tidak ditemukan di folder penyimpanan aktif. Pastikan aplikasi sudah membuka data terlebih dahulu."
                .to_string(),
        );
    }

    let parent = destination.parent().ok_or_else(|| {
        "Lokasi tujuan backup tidak valid (folder tujuan tidak ditemukan).".to_string()
    })?;
    fs::create_dir_all(parent)
        .map_err(|err| format!("Folder tujuan backup tidak dapat dibuat: {err}"))?;

    let file_name = destination
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Blaw-Backup.zip".to_string());
    let temp_path = parent.join(format!(".{file_name}.tmp"));

    let result: Result<(u64, usize, u64, u64), String> = (|| {
        let file = File::create(&temp_path)
            .map_err(|err| format!("Gagal membuat file backup sementara: {err}"))?;
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .unix_permissions(0o644);

        let db_size_bytes = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
        zip.start_file("blaw.db", options)
            .map_err(zip_err)?;
        let mut db_file =
            File::open(&db_path).map_err(|err| format!("Gagal membaca blaw.db: {err}"))?;
        std::io::copy(&mut db_file, &mut zip)
            .map_err(|err| format!("Gagal menulis blaw.db ke arsip: {err}"))?;

        let mut pdf_count = 0usize;
        let mut pdf_total_bytes = 0u64;
        if include_pdfs {
            let pdfs_dir = data_dir.join("pdfs");
            let mut files: Vec<(PathBuf, String, u64)> = Vec::new();
            collect_pdf_files(&pdfs_dir, "pdfs", &mut files)?;
            for (path, rel, size) in files {
                zip.start_file(&rel, options).map_err(zip_err)?;
                let mut pdf_file = File::open(&path)
                    .map_err(|err| format!("Gagal membaca {}: {err}", path.display()))?;
                std::io::copy(&mut pdf_file, &mut zip)
                    .map_err(|err| format!("Gagal menulis {rel} ke arsip: {err}"))?;
                pdf_count += 1;
                pdf_total_bytes += size;
            }
        }

        let created_at_unix = now_unix();
        let manifest = BackupManifest {
            app: BACKUP_APP_NAME.to_string(),
            backup_format_version: BACKUP_FORMAT_VERSION,
            db_schema_version: DB_SCHEMA_VERSION,
            created_at_unix,
            includes_pdfs: include_pdfs,
            db_size_bytes,
            pdf_count,
            pdf_total_bytes,
        };
        let manifest_json = serde_json::to_string_pretty(&manifest)
            .map_err(|err| format!("Gagal menyusun manifest.json: {err}"))?;
        zip.start_file("manifest.json", options)
            .map_err(zip_err)?;
        zip.write_all(manifest_json.as_bytes())
            .map_err(|err| format!("Gagal menulis manifest.json: {err}"))?;

        // `finish` mengembalikan File; paksa flush sebelum rename.
        let mut finished = zip.finish().map_err(zip_err)?;
        finished
            .flush()
            .map_err(|err| format!("Gagal menyelesaikan file backup: {err}"))?;
        drop(finished);
        Ok((db_size_bytes, pdf_count, pdf_total_bytes, created_at_unix))
    })();

    let (db_size_bytes, pdf_count, pdf_total_bytes, created_at_unix) = match result {
        Ok(values) => values,
        Err(err) => {
            let _ = fs::remove_file(&temp_path);
            return Err(err);
        }
    };

    // Timpa arsip lama dengan aman setelah file sementara selesai ditulis.
    if destination.exists() {
        if let Err(err) = fs::remove_file(destination) {
            let _ = fs::remove_file(&temp_path);
            return Err(format!("Gagal mengganti file backup lama: {err}"));
        }
    }
    if let Err(err) = fs::rename(&temp_path, destination) {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Gagal menyimpan file backup: {err}"));
    }

    let file_size_bytes = fs::metadata(destination).map(|m| m.len()).unwrap_or(0);
    Ok(BackupExportInfo {
        destination_path: destination.to_string_lossy().into_owned(),
        file_size_bytes,
        includes_pdfs: include_pdfs,
        db_size_bytes,
        pdf_count,
        pdf_total_bytes,
        created_at_unix,
    })
}

fn read_manifest_from_archive(
    archive: &mut ZipArchive<File>,
) -> Option<BackupManifest> {
    let mut file = archive.by_name("manifest.json").ok()?;
    let mut content = String::new();
    file.read_to_string(&mut content).ok()?;
    serde_json::from_str::<BackupManifest>(&content).ok()
}

/// Memvalidasi arsip backup Blaw! dan membaca ringkasan isinya (tidak mengekstrak).
pub fn inspect_backup_zip_file(zip_path: &Path) -> Result<BackupInspectInfo, String> {
    let meta = fs::metadata(zip_path)
        .map_err(|_| "File backup tidak ditemukan atau tidak dapat dibaca.".to_string())?;
    let file = File::open(zip_path)
        .map_err(|err| format!("Gagal membuka file backup: {err}"))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|_| "File bukan arsip .zip yang valid atau arsip rusak.".to_string())?;

    let mut has_db = false;
    let mut has_manifest = false;
    let mut includes_pdfs = false;
    let mut pdf_count = 0usize;
    let mut pdf_total_bytes = 0u64;
    let mut db_size_bytes = 0u64;

    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(zip_err)?;
        let raw_name = entry.name().map_err(zip_err)?.into_owned();
        if !is_safe_zip_entry(&raw_name) {
            return Err(format!(
                "Arsip ditolak: entri tidak aman atau tidak dikenali ({raw_name}). Backup hanya boleh berisi blaw.db, manifest.json, dan folder pdfs/."
            ));
        }
        if raw_name == "blaw.db" {
            has_db = true;
            db_size_bytes = entry.size();
        } else if raw_name == "manifest.json" {
            has_manifest = true;
        } else if raw_name.starts_with("pdfs/") && !entry.is_dir() {
            includes_pdfs = true;
            pdf_count += 1;
            pdf_total_bytes += entry.size();
        }
    }

    if !has_db && !has_manifest {
        return Err(
            "Arsip bukan backup Blaw! yang sah (tidak ditemukan blaw.db maupun manifest.json)."
                .to_string(),
        );
    }

    let manifest = read_manifest_from_archive(&mut archive);

    let created_at_unix = manifest
        .as_ref()
        .map(|m| m.created_at_unix)
        .or_else(|| {
            meta.modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|duration| duration.as_secs())
        });

    Ok(BackupInspectInfo {
        backup_filename: zip_path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Backup.zip".to_string()),
        zip_size_bytes: meta.len(),
        has_db,
        has_manifest,
        includes_pdfs: manifest
            .as_ref()
            .map(|m| m.includes_pdfs || includes_pdfs)
            .unwrap_or(includes_pdfs),
        pdf_count: if manifest.is_some() && pdf_count == 0 {
            manifest.as_ref().map(|m| m.pdf_count).unwrap_or(0)
        } else {
            pdf_count
        },
        pdf_total_bytes,
        db_size_bytes: if db_size_bytes > 0 {
            db_size_bytes
        } else {
            manifest.as_ref().map(|m| m.db_size_bytes).unwrap_or(0)
        },
        created_at_unix,
        db_schema_version: manifest.as_ref().map(|m| m.db_schema_version),
        app: manifest.as_ref().map(|m| m.app.clone()),
    })
}

/// Mengekstrak arsip backup ke `<data_dir>/restore-pending/` tanpa menyentuh
/// database/PDF aktif. Validasi Zip Slip dilakukan untuk setiap entri sebelum
/// satu byte pun ditulis.
pub fn stage_restore_zip_to(
    data_dir: &Path,
    zip_path: &Path,
) -> Result<RestoreStageInfo, String> {
    let file = File::open(zip_path)
        .map_err(|_| "File backup tidak ditemukan atau tidak dapat dibaca.".to_string())?;
    let mut archive = ZipArchive::new(file)
        .map_err(|_| "File bukan arsip .zip yang valid atau arsip rusak.".to_string())?;

    // Pass 1: validasi seluruh nama entri (termasuk direktori) sebelum ekstraksi.
    let mut has_db = false;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(zip_err)?;
        let raw_name = entry.name().map_err(zip_err)?.into_owned();
        if !is_safe_zip_entry(&raw_name) {
            return Err(format!(
                "Restore ditolak: arsip mengandung path tidak aman ({raw_name}) yang berpotensi melakukan Zip Slip."
            ));
        }
        if raw_name == "blaw.db" && !entry.is_dir() {
            has_db = true;
        }
    }
    if !has_db {
        return Err(
            "Backup tidak memiliki file blaw.db sehingga tidak dapat dipulihkan.".to_string(),
        );
    }

    let pending_dir = data_dir.join("restore-pending");
    if pending_dir.exists() {
        fs::remove_dir_all(&pending_dir)
            .map_err(|err| format!("Gagal membersihkan staging restore lama: {err}"))?;
    }
    fs::create_dir_all(&pending_dir)
        .map_err(|err| format!("Gagal membuat folder staging restore: {err}"))?;

    let mut includes_pdfs = false;
    let mut pdf_count = 0usize;
    let mut db_size_bytes = 0u64;

    let extract_result: Result<(), String> = (|| {
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).map_err(zip_err)?;
            let raw_name = entry.name().map_err(zip_err)?.into_owned();
            if !is_safe_zip_entry(&raw_name) {
                return Err(format!(
                    "Restore ditolak: path tidak aman ({raw_name})."
                ));
            }
            if entry.is_dir() {
                continue;
            }
            let normalized = raw_name.replace('\\', "/");
            if normalized == "manifest.json" {
                continue;
            }
            // Lapis kedua: pastikan path yang di-enclose benar-benar relatif.
            let enclosed = entry.enclosed_name().ok_or_else(|| {
                format!("Restore ditolak: path entri tidak aman ({raw_name}).")
            })?;
            let out_path = pending_dir.join(&enclosed);
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|err| format!("Gagal membuat folder staging: {err}"))?;
            }
            if normalized == "blaw.db" {
                db_size_bytes = entry.size();
            } else if normalized.starts_with("pdfs/") {
                includes_pdfs = true;
                pdf_count += 1;
            }
            let mut out_file = File::create(&out_path)
                .map_err(|err| format!("Gagal menyiapkan file staging {raw_name}: {err}"))?;
            std::io::copy(&mut entry, &mut out_file)
                .map_err(|err| format!("Gagal mengekstrak {raw_name}: {err}"))?;
        }
        if !pending_dir.join("blaw.db").is_file() {
            return Err("Backup tidak memiliki file blaw.db yang valid.".to_string());
        }
        Ok(())
    })();

    if let Err(err) = extract_result {
        let _ = fs::remove_dir_all(&pending_dir);
        return Err(err);
    }

    Ok(RestoreStageInfo {
        staged: true,
        pending_dir: pending_dir.to_string_lossy().into_owned(),
        includes_pdfs,
        pdf_count,
        db_size_bytes,
        message: "Backup siap dipulihkan. Tutup lalu buka ulang aplikasi Blaw! agar database dan PDF dipulihkan otomatis (backup pengaman dibuat lebih dulu)."
            .to_string(),
    })
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst)
        .map_err(|err| format!("Gagal membuat folder backup pengaman: {err}"))?;
    let entries = fs::read_dir(src)
        .map_err(|err| format!("Gagal membaca folder backup pengaman: {err}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let target = dst.join(entry.file_name());
        if meta.is_dir() {
            copy_dir_recursive(&path, &target)?;
        } else if meta.is_file() {
            fs::copy(&path, &target)
                .map_err(|err| format!("Gagal menyalin file ke backup pengaman: {err}"))?;
        }
    }
    Ok(())
}

/// Dipanggil pada startup (`setup`) SEBELUM database dibuka frontend:
/// 1. Buat backup pengaman data aktif ke `<storage_root>/pre-restore-backup/`.
/// 2. Hapus `blaw.db-wal` / `blaw.db-shm` lama.
/// 3. Pindahkan `blaw.db` (dan `pdfs/` bila ada di arsip) dari `restore-pending/`.
/// 4. Hapus folder `restore-pending/`.
pub fn apply_pending_restore_in(data_dir: &Path) -> Result<bool, String> {
    let pending_dir = data_dir.join("restore-pending");
    let pending_db = pending_dir.join("blaw.db");
    if !pending_db.is_file() {
        return Ok(false);
    }

    // 1) Backup pengaman otomatis.
    let backup_dir = data_dir.join("pre-restore-backup");
    if backup_dir.exists() {
        fs::remove_dir_all(&backup_dir)
            .map_err(|err| format!("Gagal membersihkan backup pengaman lama: {err}"))?;
    }
    fs::create_dir_all(&backup_dir)
        .map_err(|err| format!("Gagal membuat folder backup pengaman: {err}"))?;

    let active_db = data_dir.join("blaw.db");
    if active_db.is_file() {
        fs::copy(&active_db, backup_dir.join("blaw.db"))
            .map_err(|err| format!("Gagal membuat backup pengaman blaw.db: {err}"))?;
    }
    let active_pdfs = data_dir.join("pdfs");
    if active_pdfs.is_dir() {
        copy_dir_recursive(&active_pdfs, &backup_dir.join("pdfs"))?;
    }

    // 2) Hapus WAL/SHM lama agar tidak menempel ke database hasil restore.
    for stale in ["blaw.db-wal", "blaw.db-shm"] {
        let path = data_dir.join(stale);
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }

    // 3) Ganti PDF bila arsip menyertakannya.
    let pending_pdfs = pending_dir.join("pdfs");
    if pending_pdfs.is_dir() {
        if active_pdfs.exists() {
            fs::remove_dir_all(&active_pdfs)
                .map_err(|err| format!("Gagal mengganti folder PDF lama: {err}"))?;
        }
        fs::rename(&pending_pdfs, &active_pdfs)
            .or_else(|_| copy_dir_recursive(&pending_pdfs, &active_pdfs))
            .map_err(|err| format!("Gagal memulihkan folder PDF: {err}"))?;
    }

    // 4) Pindahkan database hasil restore.
    if active_db.exists() {
        fs::remove_file(&active_db)
            .map_err(|err| format!("Gagal mengganti database lama: {err}"))?;
    }
    fs::rename(&pending_db, &active_db).or_else(|_| {
        fs::copy(&pending_db, &active_db)
            .and_then(|_| fs::remove_file(&pending_db))
            .map(|_| ())
    })
    .map_err(|err| format!("Gagal memulihkan blaw.db: {err}"))?;

    // 5) Bersihkan staging.
    fs::remove_dir_all(&pending_dir)
        .map_err(|err| format!("Gagal membersihkan folder restore-pending: {err}"))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static TEST_COUNTER: AtomicU32 = AtomicU32::new(0);

    fn temp_test_dir(label: &str) -> PathBuf {
        let counter = TEST_COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "blaw-backup-test-{}-{}-{}",
            label,
            std::process::id(),
            counter
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_zip_slip_and_unsafe_entries() {
        assert!(is_safe_zip_entry("blaw.db"));
        assert!(is_safe_zip_entry("manifest.json"));
        assert!(is_safe_zip_entry("pdfs/a.pdf"));
        assert!(is_safe_zip_entry("pdfs/sub/b.pdf"));

        assert!(!is_safe_zip_entry("../evil.txt"));
        assert!(!is_safe_zip_entry("pdfs/../../evil.txt"));
        assert!(!is_safe_zip_entry("/absolute/path.txt"));
        assert!(!is_safe_zip_entry("\\windows\\system32\\evil.dll"));
        assert!(!is_safe_zip_entry("C:/Windows/evil.txt"));
        assert!(!is_safe_zip_entry("C:\\Windows\\evil.txt"));
        assert!(!is_safe_zip_entry("pdfs/evil.txt:stream"));
        assert!(!is_safe_zip_entry("other.txt"));
        assert!(!is_safe_zip_entry(""));
        assert!(!is_safe_zip_entry("pdfs")); // entri direktori harus berakhiran slash
        assert!(is_safe_zip_entry("pdfs/")); // entri direktori pdfs/ boleh (tidak diekstrak)
    }

    #[test]
    fn rejects_zip_slip_entries_in_inspect_and_stage() {
        let root = temp_test_dir("zipslip");
        let data_dir = root.join("data");
        fs::create_dir_all(&data_dir).unwrap();
        fs::write(data_dir.join("blaw.db"), b"ACTIVE-DB").unwrap();

        let zip_path = root.join("evil.zip");
        {
            let file = File::create(&zip_path).unwrap();
            let mut zip = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            zip.start_file("blaw.db", opts).unwrap();
            zip.write_all(b"EVIL-DB").unwrap();
            zip.start_file("../evil.txt", opts).unwrap();
            zip.write_all(b"pwned").unwrap();
            zip.finish().unwrap();
        }

        let inspect_err = inspect_backup_zip_file(&zip_path).unwrap_err();
        assert!(inspect_err.contains("tidak aman"), "inspect harus menolak zip slip: {inspect_err}");
        let stage_err = stage_restore_zip_to(&data_dir, &zip_path).unwrap_err();
        assert!(stage_err.contains("Zip Slip") || stage_err.contains("tidak aman"));
        // Tidak boleh ada file jahat yang tertulis di luar staging.
        assert!(!root.join("evil.txt").exists());
        assert_eq!(fs::read(data_dir.join("blaw.db")).unwrap(), b"ACTIVE-DB");
        assert!(!data_dir.join("restore-pending").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn export_inspect_stage_apply_cycle() {
        let root = temp_test_dir("cycle");
        let data_dir = root.join("BlawData");
        fs::create_dir_all(data_dir.join("pdfs")).unwrap();
        fs::write(data_dir.join("blaw.db"), b"DB-VERSI-BACKUP").unwrap();
        fs::write(data_dir.join("pdfs/salinan.pdf"), b"%PDF-1.4 isi backup").unwrap();

        let destination = root.join("tujuan/Blaw-Backup-2026-12-28.zip");
        let export = export_backup_zip_to(&data_dir, &destination, true).unwrap();
        assert!(destination.is_file());
        assert_eq!(export.includes_pdfs, true);
        assert_eq!(export.pdf_count, 1);
        assert_eq!(export.pdf_total_bytes, 19);
        assert!(export.file_size_bytes > 0);
        assert!(!root.join("tujuan/.Blaw-Backup-2026-12-28.zip.tmp").exists());

        let inspect = inspect_backup_zip_file(&destination).unwrap();
        assert!(inspect.has_db);
        assert!(inspect.has_manifest);
        assert!(inspect.includes_pdfs);
        assert_eq!(inspect.pdf_count, 1);
        assert_eq!(inspect.db_size_bytes, 15);
        assert_eq!(inspect.db_schema_version, Some(DB_SCHEMA_VERSION));
        assert_eq!(inspect.app.as_deref(), Some("Blaw!"));
        assert!(inspect.created_at_unix.unwrap_or(0) > 0);

        // Ubah data aktif sebelum restore.
        fs::write(data_dir.join("blaw.db"), b"DB-VERSI-BARU").unwrap();
        fs::remove_file(data_dir.join("pdfs/salinan.pdf")).unwrap();
        fs::write(data_dir.join("pdfs/baru.pdf"), b"PDF BARU").unwrap();
        fs::write(data_dir.join("blaw.db-wal"), b"wal lama").unwrap();
        fs::write(data_dir.join("blaw.db-shm"), b"shm lama").unwrap();

        let staged = stage_restore_zip_to(&data_dir, &destination).unwrap();
        assert!(staged.staged);
        assert_eq!(staged.pdf_count, 1);
        assert!(data_dir.join("restore-pending/blaw.db").is_file());
        // Staging WAJIB tidak menimpa database aktif.
        assert_eq!(fs::read(data_dir.join("blaw.db")).unwrap(), b"DB-VERSI-BARU");
        assert!(data_dir.join("pdfs/baru.pdf").is_file());

        let applied = apply_pending_restore_in(&data_dir).unwrap();
        assert!(applied);

        // Database & PDF dipulihkan; WAL/SHM lama hilang; backup pengaman ada.
        assert_eq!(fs::read(data_dir.join("blaw.db")).unwrap(), b"DB-VERSI-BACKUP");
        assert_eq!(
            fs::read(data_dir.join("pdfs/salinan.pdf")).unwrap(),
            b"%PDF-1.4 isi backup"
        );
        assert!(!data_dir.join("pdfs/baru.pdf").exists());
        assert!(!data_dir.join("blaw.db-wal").exists());
        assert!(!data_dir.join("blaw.db-shm").exists());
        assert!(!data_dir.join("restore-pending").exists());
        assert_eq!(
            fs::read(data_dir.join("pre-restore-backup/blaw.db")).unwrap(),
            b"DB-VERSI-BARU",
            "backup pengaman harus berisi data aktif sebelum restore"
        );
        assert!(data_dir.join("pre-restore-backup/pdfs/baru.pdf").is_file());

        // Tanpa pending â†’ no-op.
        assert_eq!(apply_pending_restore_in(&data_dir).unwrap(), false);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn export_without_pdfs_and_invalid_files() {
        let root = temp_test_dir("nopdf");
        let data_dir = root.join("BlawData");
        fs::create_dir_all(&data_dir).unwrap();
        fs::write(data_dir.join("blaw.db"), b"DB-SQLITE").unwrap();

        let destination = root.join("tanpa-pdf.zip");
        let export = export_backup_zip_to(&data_dir, &destination, false).unwrap();
        assert_eq!(export.includes_pdfs, false);
        assert_eq!(export.pdf_count, 0);
        let inspect = inspect_backup_zip_file(&destination).unwrap();
        assert_eq!(inspect.includes_pdfs, false);
        assert_eq!(inspect.has_db, true);

        // File non-zip ditolak dengan pesan jelas, bukan panic.
        let not_zip = root.join("bukan.zip");
        fs::write(&not_zip, b"ini bukan arsip zip").unwrap();
        assert!(inspect_backup_zip_file(&not_zip).is_err());
        assert!(stage_restore_zip_to(&data_dir, &not_zip).is_err());

        // DB tidak ada â†’ error jelas.
        let empty_dir = root.join("kosong");
        fs::create_dir_all(&empty_dir).unwrap();
        let err = export_backup_zip_to(&empty_dir, &root.join("x.zip"), false).unwrap_err();
        assert!(err.contains("blaw.db"));

        let _ = fs::remove_dir_all(&root);
    }
}
