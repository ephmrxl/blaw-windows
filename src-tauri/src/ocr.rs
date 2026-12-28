// Paket bahasa OCR Indonesia offline: disimpan sekali di
// `<storage_root>/tessdata/ind.traineddata`, lalu dibaca sebagai byte oleh
// frontend dan diberikan langsung ke tesseract.js (tanpa fetch CDN saat OCR).

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

pub const OCR_LANG_CODE: &str = "ind";
pub const OCR_LANG_FILE: &str = "ind.traineddata";
pub const OCR_USER_AGENT: &str = "Blaw/0.1 (Windows; Aplikasi Studi Hukum Indonesia; OCR)";

const PRIMARY_URL: &str =
    "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/ind.traineddata";
const FALLBACK_URL: &str =
    "https://cdn.jsdelivr.net/npm/@tesseract.js-data/ind/4.0.0_best_int/ind.traineddata.gz";

#[derive(Debug, Clone, Serialize)]
pub struct OcrLangStatus {
    pub exists: bool,
    pub path: String,
    pub size_bytes: u64,
    pub language: String,
}

pub fn tessdata_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("tessdata")
}

pub fn ocr_lang_path(data_dir: &Path) -> PathBuf {
    tessdata_dir(data_dir).join(OCR_LANG_FILE)
}

pub fn ocr_lang_status_in(data_dir: &Path) -> OcrLangStatus {
    let path = ocr_lang_path(data_dir);
    let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    OcrLangStatus {
        exists: path.is_file() && size_bytes > 0,
        path: path.to_string_lossy().into_owned(),
        size_bytes,
        language: OCR_LANG_CODE.to_string(),
    }
}

pub fn read_ocr_lang_bytes_in(data_dir: &Path) -> Result<Vec<u8>, String> {
    let path = ocr_lang_path(data_dir);
    if !path.is_file() {
        return Err(
            "Paket bahasa OCR Indonesia belum diunduh. Klik \"Unduh Paket Bahasa OCR Indonesia\" terlebih dahulu."
                .to_string(),
        );
    }
    fs::read(&path).map_err(|err| format!("Gagal membaca paket bahasa OCR: {err}"))
}

fn looks_like_html(bytes: &[u8]) -> bool {
    let prefix = &bytes[..bytes.len().min(512)];
    let text = String::from_utf8_lossy(prefix).trim_start().to_lowercase();
    text.starts_with("<!doctype html") || text.starts_with("<html") || text.contains("<body")
}

/// Mengunduh `ind.traineddata` sekali ke `<storage_root>/tessdata/`.
/// Mencoba sumber utama (tessdata_fast) lalu cadangan (paket tesseract.js-data,
/// yang boleh berupa gzip — tesseract.js mendeteksi magic gzip otomatis).
pub async fn download_ocr_lang_pack_in(data_dir: &Path) -> Result<OcrLangStatus, String> {
    let dir = tessdata_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|err| format!("Gagal membuat folder tessdata: {err}"))?;
    let target = ocr_lang_path(data_dir);
    let temp_path = dir.join(format!("{OCR_LANG_FILE}.download"));

    let client = reqwest::Client::builder()
        .user_agent(OCR_USER_AGENT)
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|err| format!("Gagal menyiapkan klien unduhan OCR: {err}"))?;

    let mut last_error = String::new();
    for url in [PRIMARY_URL, FALLBACK_URL] {
        let response = match client.get(url).send().await {
            Ok(resp) => resp,
            Err(err) => {
                last_error = if err.is_timeout() {
                    "koneksi ke server paket bahasa habis waktu".to_string()
                } else if err.is_connect() {
                    "tidak dapat terhubung ke server paket bahasa".to_string()
                } else {
                    format!("kesalahan jaringan: {err}")
                };
                continue;
            }
        };
        if !response.status().is_success() {
            last_error = format!("server merespons HTTP {}", response.status().as_u16());
            continue;
        }
        let bytes = match response.bytes().await {
            Ok(bytes) => bytes,
            Err(err) => {
                last_error = format!("gagal membaca data paket bahasa: {err}");
                continue;
            }
        };
        if bytes.len() < 100_000 {
            last_error = "ukuran paket bahasa tidak wajar (terlalu kecil)".to_string();
            continue;
        }
        if looks_like_html(&bytes) {
            last_error = "server mengirim halaman HTML, bukan file paket bahasa".to_string();
            continue;
        }
        if let Err(err) = fs::write(&temp_path, &bytes) {
            last_error = format!("gagal menulis paket bahasa ke disk: {err}");
            continue;
        }
        if target.exists() {
            let _ = fs::remove_file(&target);
        }
        if let Err(err) = fs::rename(&temp_path, &target) {
            let _ = fs::remove_file(&temp_path);
            last_error = format!("gagal menyimpan paket bahasa: {err}");
            continue;
        }
        return Ok(ocr_lang_status_in(data_dir));
    }

    let _ = fs::remove_file(&temp_path);
    Err(format!(
        "Gagal mengunduh paket bahasa OCR Indonesia ({last_error}). Pastikan koneksi internet aktif lalu coba lagi."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_and_read_handle_missing_then_present_file() {
        let dir = std::env::temp_dir().join(format!("blaw-ocr-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let status = ocr_lang_status_in(&dir);
        assert!(!status.exists);
        assert!(read_ocr_lang_bytes_in(&dir).is_err());

        let tessdir = tessdata_dir(&dir);
        fs::create_dir_all(&tessdir).unwrap();
        fs::write(ocr_lang_path(&dir), b"dummy-traineddata").unwrap();
        let status = ocr_lang_status_in(&dir);
        assert!(status.exists);
        assert_eq!(status.size_bytes, 17);
        assert_eq!(read_ocr_lang_bytes_in(&dir).unwrap(), b"dummy-traineddata");

        assert!(looks_like_html(b"<!DOCTYPE html><html><body>error</body></html>"));
        assert!(looks_like_html(b"  <html>oops</html>"));
        assert!(!looks_like_html(b"\x1f\x8b\x08\x00binary gzip"));

        let _ = fs::remove_dir_all(&dir);
    }
}
