// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod backup;
mod ocr;
mod online;

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

// ---------- Struktur data ----------

#[derive(Clone, Serialize)]
struct PdfDownloadProgress {
    received_bytes: u64,
    total_bytes: Option<u64>,
    file_name: String,
}

#[derive(Serialize)]
struct DownloadedPdf {
    file_name: String,
    local_pdf_path: String,
    pdf_size_bytes: u64,
}

#[derive(Serialize)]
struct PdfStorageFile {
    file_name: String,
    local_pdf_path: String,
    size_bytes: u64,
    modified_unix: u64,
}

#[derive(Serialize)]
struct PdfStorageStats {
    pdfs_dir: String,
    total_bytes: u64,
    file_count: usize,
    files: Vec<PdfStorageFile>,
}

#[derive(Serialize)]
struct StorageConfigInfo {
    active_root: String,
    default_root: String,
    pdfs_dir: String,
    is_custom: bool,
    mode: String,
}

// ---------- Path & sanitasi ----------

/// Lokasi file konfigurasi penyimpanan kustom di app_local_data_dir (selalu writable).
fn storage_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let local_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|err| format!("Gagal menentukan folder data aplikasi: {err}"))?;
    fs::create_dir_all(&local_dir).map_err(|err| err.to_string())?;
    Ok(local_dir.join("storage-root.txt"))
}

/// Default folder BlawData:
/// - Mode debug/dev: <CWD>/BlawData agar database uji di root proyek tetap terpakai.
/// - Mode release (packaged): <app_local_data_dir>/BlawData agar TIDAK menulis ke Program Files.
fn default_blaw_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        let base = std::env::current_dir().map_err(|err| err.to_string())?;
        Ok(base.join("BlawData"))
    } else {
        let local_dir = app
            .path()
            .app_local_data_dir()
            .map_err(|err| format!("Gagal menentukan folder data lokal Windows: {err}"))?;
        Ok(local_dir.join("BlawData"))
    }
}

fn read_custom_storage_dir(app: &AppHandle) -> Option<PathBuf> {
    let cfg_path = storage_config_path(app).ok()?;
    let raw = fs::read_to_string(cfg_path).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    if path.is_absolute() {
        Some(path)
    } else {
        None
    }
}

fn blaw_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(custom) = read_custom_storage_dir(app) {
        return Ok(custom);
    }
    default_blaw_data_dir(app)
}

fn pdfs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(blaw_data_dir(app)?.join("pdfs"))
}

/// Sanitasi nama file agar bebas karakter ilegal Windows
/// (\ / : * ? " < > | + karakter kontrol), tanpa spasi/titik di ujung,
/// dan selalu berakhiran `.pdf`.
fn sanitize_file_name(raw: &str) -> String {
    let mut cleaned: String = raw
        .chars()
        .filter(|ch| {
            !matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                && !ch.is_control()
        })
        .collect();
    cleaned = cleaned
        .trim()
        .trim_matches(|ch: char| ch == '.' || ch == ' ')
        .to_string();
    if cleaned.is_empty() {
        cleaned = "pdf".to_string();
    }
    if cleaned.chars().count() > 180 {
        let truncated: String = cleaned.chars().take(180).collect();
        cleaned = truncated
            .trim()
            .trim_matches(|ch: char| ch == '.' || ch == ' ')
            .to_string();
        if cleaned.is_empty() {
            cleaned = "pdf".to_string();
        }
    }
    if !cleaned.to_lowercase().ends_with(".pdf") {
        cleaned.push_str(".pdf");
    }
    cleaned
}

/// Nama unik di dalam folder pdfs/ (menambah sufiks -1, -2, ... bila bentrok).
fn unique_path(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = file_name.strip_suffix(".pdf").unwrap_or(file_name);
    let mut counter = 1u32;
    loop {
        let candidate = dir.join(format!("{stem}-{counter}.pdf"));
        if !candidate.exists() {
            return candidate;
        }
        counter += 1;
    }
}

/// Validasi keamanan: path final HARUS berada di dalam <storage>/pdfs/.
/// Mencegah path traversal (mis. "../../Windows/system32/x.pdf").
fn validate_inside_pdfs(app: &AppHandle, path: &Path) -> Result<PathBuf, String> {
    let pdfs = pdfs_dir(app)?;
    let canonical_dir = fs::canonicalize(&pdfs)
        .map_err(|_| "Folder BlawData/pdfs/ belum tersedia.".to_string())?;
    let canonical_file = fs::canonicalize(path)
        .map_err(|_| "File tidak ditemukan.".to_string())?;
    if !canonical_file.starts_with(&canonical_dir) {
        return Err(
            "Operasi ditolak: path berada di luar folder BlawData/pdfs/ (pencegahan path traversal)."
                .to_string(),
        );
    }
    Ok(canonical_file)
}

// ---------- Command umum ----------

/// Memastikan direktori penyimpanan `BlawData` (beserta `pdfs/`) tersedia:
/// - Dev: `<CWD>/BlawData` (atau folder kustom bila dipilih pengguna)
/// - Release: `<app_local_data_dir>/BlawData` (atau folder kustom bila dipilih pengguna)
/// Lalu mengembalikan path absolutnya untuk koneksi database SQLite.
#[tauri::command]
fn ensure_storage_dir(app: AppHandle) -> Result<String, String> {
    let storage_dir = blaw_data_dir(&app)?;
    fs::create_dir_all(storage_dir.join("pdfs")).map_err(|err| err.to_string())?;
    storage_dir
        .to_str()
        .map(str::to_string)
        .ok_or_else(|| "Path penyimpanan tidak valid (non-UTF8).".to_string())
}

/// Mengembalikan path absolut folder PDF (`<storage>/pdfs`), dibuat bila belum ada.
#[tauri::command]
fn get_pdf_storage_dir(app: AppHandle) -> Result<String, String> {
    let dir = pdfs_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    dir.to_str()
        .map(str::to_string)
        .ok_or_else(|| "Path folder PDF tidak valid (non-UTF8).".to_string())
}

/// Membaca informasi konfigurasi lokasi penyimpanan data aktif.
#[tauri::command]
fn get_storage_config(app: AppHandle) -> Result<StorageConfigInfo, String> {
    let default_root = default_blaw_data_dir(&app)?;
    let custom_root = read_custom_storage_dir(&app);
    let active_root = custom_root.clone().unwrap_or_else(|| default_root.clone());
    let pdfs = active_root.join("pdfs");
    Ok(StorageConfigInfo {
        active_root: active_root.to_string_lossy().into_owned(),
        default_root: default_root.to_string_lossy().into_owned(),
        pdfs_dir: pdfs.to_string_lossy().into_owned(),
        is_custom: custom_root.is_some(),
        mode: if cfg!(debug_assertions) {
            "dev".to_string()
        } else {
            "release".to_string()
        },
    })
}

/// Menyimpan folder penyimpanan kustom (validasi absolut & writable).
/// Kirim `None` atau string kosong untuk mengembalikan ke lokasi default.
#[tauri::command]
fn set_custom_storage_dir(
    app: AppHandle,
    path: Option<String>,
) -> Result<StorageConfigInfo, String> {
    let cfg_path = storage_config_path(&app)?;
    let trimmed = path.as_deref().map(str::trim).unwrap_or("");

    if trimmed.is_empty() {
        let _ = fs::remove_file(&cfg_path);
        return get_storage_config(app);
    }

    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err("Pilih path folder absolut yang valid (mis. D:\\BlawData).".to_string());
    }

    fs::create_dir_all(target.join("pdfs"))
        .map_err(|err| format!("Folder tidak dapat ditulis atau dibuat: {err}"))?;
    // Uji tulis kecil untuk memastikan izin write benar-benar tersedia.
    let probe_path = target.join(".blaw_write_test");
    fs::write(&probe_path, b"ok")
        .map_err(|err| format!("Folder tidak memiliki izin tulis: {err}"))?;
    let _ = fs::remove_file(&probe_path);

    let canonical = fs::canonicalize(&target).unwrap_or(target);
    // Bersihkan prefix Windows verbatim \\?\ agar ramah dipakai URL sqlite: & Explorer.
    let display_path = canonical
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();

    fs::write(&cfg_path, &display_path)
        .map_err(|err| format!("Gagal menyimpan konfigurasi lokasi penyimpanan: {err}"))?;

    get_storage_config(app)
}

// ---------- Download PDF on-demand (streaming + progres + validasi %PDF-) ----------

#[tauri::command]
async fn download_pdf(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    file_name: Option<String>,
) -> Result<DownloadedPdf, String> {
    use futures_util::StreamExt;

    let parsed =
        reqwest::Url::parse(&url).map_err(|_| "URL tidak valid.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Hanya URL dengan skema http/https yang diizinkan.".to_string());
    }

    let derived_name = file_name
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| {
            parsed
                .path_segments()
                .and_then(|mut segments| segments.next_back().map(str::to_string))
                .unwrap_or_else(|| "pdf".to_string())
        });
    let file_name = sanitize_file_name(&derived_name);

    let client = reqwest::Client::new();
    let response = client
        .get(parsed)
        .send()
        .await
        .map_err(|err| format!("Gagal terhubung ke server: {err}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "Server merespons dengan status {} — pastikan URL PDF benar.",
            response.status()
        ));
    }
    let total_bytes = response.content_length();

    let dir = pdfs_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let final_path = unique_path(&dir, &file_name);
    let temp_name = final_path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "pdf".to_string());
    let temp_path = dir.join(format!("{temp_name}.download"));

    let mut stream = response.bytes_stream();
    let mut file = fs::File::create(&temp_path).map_err(|err| err.to_string())?;
    let mut received: u64 = 0;
    let mut header: Vec<u8> = Vec::new();
    let mut last_emit = Instant::now();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| format!("Unduhan terputus: {err}"))?;

        // Validasi magic number %PDF- sebelum file dianggap sah.
        if header.len() < 5 {
            header.extend_from_slice(chunk.get(..5 - header.len()).unwrap_or(&chunk));
            if header.len() >= 5 && &header[..5] != b"%PDF-" {
                drop(file);
                let _ = fs::remove_file(&temp_path);
                return Err(
                    "Respons bukan berkas PDF (header tidak diawali %PDF-). Kemungkinan halaman HTML error — periksa URL-nya."
                        .to_string(),
                );
            }
        }

        file.write_all(&chunk)
            .map_err(|err| format!("Gagal menulis file: {err}"))?;
        received += chunk.len() as u64;

        // Emisi progres maksimal ~8x/detik agar IPC tetap ringan.
        if last_emit.elapsed().as_millis() >= 120 {
            last_emit = Instant::now();
            let _ = window.emit(
                "pdf-download-progress",
                PdfDownloadProgress {
                    received_bytes: received,
                    total_bytes,
                    file_name: file_name.clone(),
                },
            );
        }
    }

    drop(file);
    if received == 0 {
        let _ = fs::remove_file(&temp_path);
        return Err("Server tidak mengirim data apa pun.".to_string());
    }
    fs::rename(&temp_path, &final_path).map_err(|err| err.to_string())?;

    let size = fs::metadata(&final_path)
        .map(|meta| meta.len())
        .unwrap_or(received);
    let final_name = final_path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let _ = window.emit(
        "pdf-download-progress",
        PdfDownloadProgress {
            received_bytes: size,
            total_bytes: Some(size),
            file_name: final_name.clone(),
        },
    );

    Ok(DownloadedPdf {
        file_name: final_name,
        local_pdf_path: final_path.to_string_lossy().into_owned(),
        pdf_size_bytes: size,
    })
}

/// Menyalin file PDF lokal (hasil drag-and-drop / picker) ke <storage>/pdfs/.
#[tauri::command]
async fn copy_pdf_file(
    app: AppHandle,
    src_path: String,
    file_name: Option<String>,
) -> Result<DownloadedPdf, String> {
    let source = Path::new(&src_path);
    if !source.is_file() {
        return Err("File sumber tidak ditemukan.".to_string());
    }
    let ext_ok = source
        .extension()
        .map(|ext| ext.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !ext_ok {
        return Err("Hanya file dengan ekstensi .pdf yang dapat diimpor.".to_string());
    }

    // Validasi magic number %PDF- di awal file.
    let mut probe = [0u8; 5];
    let mut file = fs::File::open(source).map_err(|err| err.to_string())?;
    let read = file.read(&mut probe).map_err(|err| err.to_string())?;
    if read >= 5 && &probe[..5] != b"%PDF-" {
        return Err("File bukan PDF yang valid (header tidak diawali %PDF-).".to_string());
    }

    let derived_name = file_name
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            source
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "pdf".to_string());
    let file_name = sanitize_file_name(&derived_name);

    let dir = pdfs_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let final_path = unique_path(&dir, &file_name);
    fs::copy(source, &final_path).map_err(|err| err.to_string())?;

    let size = fs::metadata(&final_path)
        .map(|meta| meta.len())
        .unwrap_or(0);
    Ok(DownloadedPdf {
        file_name: final_path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        local_pdf_path: final_path.to_string_lossy().into_owned(),
        pdf_size_bytes: size,
    })
}

// ---------- Pembacaan / penghapusan (tervalidasi di dalam pdfs/) ----------

/// Membaca isi file PDF (hanya diizinkan untuk file di dalam <storage>/pdfs/).
/// Vec<u8> dikirim sebagai payload biner IPC (ArrayBuffer di frontend).
#[tauri::command]
async fn read_pdf_file(app: AppHandle, path: String) -> Result<Vec<u8>, String> {
    let canonical = validate_inside_pdfs(&app, Path::new(&path))?;
    fs::read(&canonical).map_err(|err| format!("Gagal membaca file PDF: {err}"))
}

/// Menghapus file PDF (hanya diizinkan untuk file di dalam <storage>/pdfs/).
#[tauri::command]
async fn delete_pdf_file(app: AppHandle, path: String) -> Result<(), String> {
    let canonical = validate_inside_pdfs(&app, Path::new(&path))?;
    fs::remove_file(&canonical).map_err(|err| format!("Gagal menghapus file: {err}"))
}

/// Statistik folder penyimpanan PDF: total ukuran, jumlah file, dan daftar lengkap.
#[tauri::command]
async fn get_pdf_storage_stats(app: AppHandle) -> Result<PdfStorageStats, String> {
    let dir = pdfs_dir(&app)?;
    let mut files: Vec<PdfStorageFile> = Vec::new();
    let mut total_bytes: u64 = 0;

    if dir.is_dir() {
        let entries = fs::read_dir(&dir).map_err(|err| err.to_string())?;
        for entry in entries {
            let entry = entry.map_err(|err| err.to_string())?;
            let path = entry.path();
            let is_pdf = path
                .extension()
                .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);
            if !is_pdf || !path.is_file() {
                continue;
            }
            let meta = fs::metadata(&path).map_err(|err| err.to_string())?;
            let modified_unix = meta
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|duration| duration.as_secs())
                .unwrap_or(0);
            total_bytes += meta.len();
            files.push(PdfStorageFile {
                file_name: path
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                local_pdf_path: path.to_string_lossy().into_owned(),
                size_bytes: meta.len(),
                modified_unix,
            });
        }
    }

    files.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));

    Ok(PdfStorageStats {
        pdfs_dir: dir.to_string_lossy().into_owned(),
        total_bytes,
        file_count: files.len(),
        files,
    })
}

#[tauri::command]
async fn search_regulations_online(
    query: online::OnlineSearchQuery,
) -> Result<Vec<online::OnlineSearchItem>, online::OnlineError> {
    online::search_online(query).await
}

#[tauri::command]
async fn fetch_regulation_detail_online(
    provider: String,
    url: String,
) -> Result<online::OnlineRegulationDetail, online::OnlineError> {
    online::fetch_detail_online(&provider, &url).await
}

// ---------- Backup & Restore .zip ----------

#[tauri::command]
async fn export_backup_zip(
    app: AppHandle,
    destination_path: String,
    include_pdfs: bool,
) -> Result<backup::BackupExportInfo, String> {
    let data_dir = blaw_data_dir(&app)?;
    backup::export_backup_zip_to(&data_dir, Path::new(&destination_path), include_pdfs)
}

#[tauri::command]
async fn inspect_backup_zip(zip_path: String) -> Result<backup::BackupInspectInfo, String> {
    backup::inspect_backup_zip_file(Path::new(&zip_path))
}

#[tauri::command]
async fn stage_restore_backup_zip(
    app: AppHandle,
    zip_path: String,
) -> Result<backup::RestoreStageInfo, String> {
    let data_dir = blaw_data_dir(&app)?;
    backup::stage_restore_zip_to(&data_dir, Path::new(&zip_path))
}

// ---------- Paket Bahasa OCR Indonesia (offline-first) ----------

#[tauri::command]
fn get_ocr_lang_status(app: AppHandle) -> Result<ocr::OcrLangStatus, String> {
    let data_dir = blaw_data_dir(&app)?;
    Ok(ocr::ocr_lang_status_in(&data_dir))
}

#[tauri::command]
async fn download_ocr_lang_pack(app: AppHandle) -> Result<ocr::OcrLangStatus, String> {
    let data_dir = blaw_data_dir(&app)?;
    ocr::download_ocr_lang_pack_in(&data_dir).await
}

#[tauri::command]
async fn read_ocr_lang_file(app: AppHandle) -> Result<Vec<u8>, String> {
    let data_dir = blaw_data_dir(&app)?;
    ocr::read_ocr_lang_bytes_in(&data_dir)
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Protokol kustom lokal khusus model bahasa OCR: hanya melayani
        // `<storage_root>/tessdata/ind.traineddata` (tidak membuka file lain).
        // Membuat tesseract.js 100% offline tanpa melonggarkan CSP untuk CDN.
        .register_uri_scheme_protocol("blawocr", |ctx, request| {
            let path = request.uri().path();
            if path == "/ind.traineddata" {
                if let Ok(data_dir) = blaw_data_dir(ctx.app_handle()) {
                    if let Ok(bytes) = ocr::read_ocr_lang_bytes_in(&data_dir) {
                        return tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", "application/octet-stream")
                            .header("Access-Control-Allow-Origin", "*")
                            .header("Cache-Control", "no-store")
                            .body(bytes)
                            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
                    }
                }
            }
            tauri::http::Response::builder()
                .status(404)
                .header("Content-Type", "text/plain; charset=utf-8")
                .header("Access-Control-Allow-Origin", "*")
                .body(b"Berkas model bahasa OCR tidak ditemukan.".to_vec())
                .unwrap()
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Terapkan restore yang tertunda SEBELUM frontend membuka database.
            if let Ok(data_dir) = blaw_data_dir(app.handle()) {
                if let Err(err) = backup::apply_pending_restore_in(&data_dir) {
                    eprintln!("Gagal menerapkan restore backup yang tertunda: {err}");
                }
            }
            #[cfg(target_os = "windows")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    use window_vibrancy::{apply_acrylic, apply_mica};
                    // Windows 11: Mica. Windows 10 (build >= 1809): fallback Acrylic
                    // bernuansa biru gelap lembut; versi lebih lama pakai warna solid CSS.
                    if apply_mica(&window, None).is_err() {
                        let _ = apply_acrylic(&window, Some((15, 23, 42, 220)));
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            ensure_storage_dir,
            get_pdf_storage_dir,
            get_storage_config,
            set_custom_storage_dir,
            download_pdf,
            copy_pdf_file,
            read_pdf_file,
            delete_pdf_file,
            get_pdf_storage_stats,
            search_regulations_online,
            fetch_regulation_detail_online,
            export_backup_zip,
            inspect_backup_zip,
            stage_restore_backup_zip,
            get_ocr_lang_status,
            download_ocr_lang_pack,
            read_ocr_lang_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
