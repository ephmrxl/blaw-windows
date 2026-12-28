// Provider Discovery API pasal.id (/api/v1)
// HANYA untuk metadata, status hukum, dan tautan ke halaman Pasal.id.
// JANGAN melakukan scraping halaman web pasal.id.
// JANGAN mengambil teks lengkap pasal dari pasal.id.
// JANGAN membuat mekanisme rotasi multi-akun/token untuk menghindari batas kuota.

use super::{
    decode_html_entities, extract_type_number_year, fetch_html, map_blaw_status, resolve_url,
    strip_tags, OnlineError, OnlineRegulationDetail, OnlineRelation, OnlineSearchItem, OnlineSearchQuery,
};

pub const PROVIDER_ID: &str = "pasal_id";
const BASE_URL: &str = "https://api.pasal.id/v1";

// Struktur response dari Discovery API pasal.id (dipastikan sesuai dokumentasi resmi).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasalSearchResult {
    pub status: String,
    pub data: Vec<PasalSearchHit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasalSearchHit {
    pub id: String,
    pub title: String,
    pub type: String,
    pub number: String,
    pub year: Option<i32>,
    pub status: String,
    pub url: String, // tautan ke halaman pasal.id
    pub pdf_url: Option<String>, // jika ada, tapi hanya metadata
    pub about: Option<String>,
}

// ---------- Helper: bangun URL search ke Discovery API pasal.id ----------

fn build_pasal_search_url(query: &OnlineSearchQuery) -> String {
    let mut combined = query.keywords.trim().to_string();
    if let Some(nomor) = query.nomor.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !combined.to_lowercase().contains(&nomor.to_lowercase()) {
            combined = format!("{combined} {nomor}").trim().to_string();
        }
    }
    if let Some(tahun) = query.tahun.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !combined.contains(tahun) {
            combined = format!("{combined} {tahun}").trim().to_string();
        }
    }
    format!("{BASE_URL}/search?q={}", urlencoding::encode(&combined))
}

// ---------- Orchestrator publik (dipanggil dari command Tauri) ----------

pub async fn search_online(
    query: OnlineSearchQuery,
) -> Result<Vec<OnlineSearchItem>, OnlineError> {
    let keywords = query.keywords.trim();
    let nomor = query.nomor.as_deref().map(str::trim).unwrap_or("");
    let tahun = query.tahun.as_deref().map(str::trim).unwrap_or("");

    if keywords.is_empty() && nomor.is_empty() && tahun.is_empty() {
        return Err(OnlineError::new(
            "invalid_input",
            "Masukkan kata kunci, nomor, atau tahun peraturan terlebih dahulu.",
            None,
        ));
    }

    // Gunakan cache singkat (5 menit) untuk menghindari request berulang ke endpoint yang sama.
    let cache_key = format!(
        "pasal_id|{}|{}|{}|{}",
        keywords.to_lowercase(),
        query.jenis.as_deref().unwrap_or(""),
        tahun,
        nomor
    );

    // NOTE: Cache searching di-implementasikan di level invoke Tauri, bukan di sini.
    // Kita langsung request ke API.

    let url = build_pasal_search_url(&query);
    let html = fetch_html(&url, None).await?;

    // Parse JSON response dari Pasal.id Discovery API.
    let search_result: PasalSearchResult = match serde_json::from_str(&html) {
        Ok(result) => result,
        Err(_) => {
            // Jika gagal parse, kemungkinan format respons berubah atau token tidak valid.
            return Err(OnlineError::new(
                "parse_error",
                "Format respons Pasal.id API tidak dikenali (bisa berubah atau token tidak valid).",
                None,
            ));
        }
    };

    let mut results = Vec::new();

    for hit in &search_result.data {
        let (reg_type, number, year) = extract_type_number_year(&hit.title);
        let about = hit.about.clone();

        results.push(OnlineSearchItem {
            source_provider: PROVIDER_ID.to_string(),
            source_url: hit.url.clone(),
            title: hit.title.clone(),
            about,
            reg_type,
            number: hit.number.clone(),
            year: hit.year,
            status_snippet: Some(hit.status.clone()),
            pdf_url: hit.pdf_url.clone(),
        });
    }

    Ok(results)
}

/// Fetch detail peraturan dari Pasal.id Discovery API (/api/v1).
/// Hanya metadata & status, tidak ada teks lengkap pasal.
pub async fn fetch_detail_online(
    provider: &str,
    url: &str,
) -> Result<OnlineRegulationDetail, OnlineError> {
    let trimmed_url = url.trim();
    if trimmed_url.is_empty() {
        return Err(OnlineError::new(
            "invalid_input",
            "URL detail peraturan kosong.",
            None,
        ));
    }

    // Pastikan menggunakan endpoint resmi Pasal.id Discovery API.
    let normalized_provider = provider.trim().to_lowercase();
    if normalized_provider != PROVIDER_ID {
        return Err(OnlineError::new(
            "invalid_input",
            "Provider tidak valid untuk fetch detail.",
            None,
        ));
    }

    // Ambil dari url yang sudah ada (asumsi url adalah ke halaman pasal.id).
    // Di sinilah kita melakukan request ke /api/v1 endpoint.
    let url_to_fetch = if trimmed_url.starts_with("http://") || trimmed_url.starts_with("https://") {
        trimmed_url.to_string()
    } else {
        format!("{BASE_URL}{}", trimmed_url)
    };

    let html = fetch_html(&url_to_fetch, None).await?;

    // Parse JSON response.
    let detail: PasalDetailResult = match serde_json::from_str(&html) {
        Ok(d) => d,
        Err(_) => {
            return Err(OnlineError::new(
                "parse_error",
                "Format respons Pasal.id detail API tidak dikenali (bisa berubah).",
                None,
            ));
        }
    };

    // Mapping ke OnlineRegulationDetail.
    let reg_type = detail
        .data
        .get(0)
        .map(|d| extract_type_number_year(&d.title).0)
        .unwrap_or_default();
    let number = detail
        .data
        .get(0)
        .map(|d| d.number.clone())
        .unwrap_or_default();
    let year = detail.data.get(0).and_then(|d| d.year);
    let about = detail.data.get(0).and_then(|d| d.about.clone());
    let status = detail
        .data
        .get(0)
        .map(|d| d.status.clone())
        .unwrap_or_else(|| "Berlaku".to_string());

    // Extract relations if available.
    let relations = detail
        .data
        .get(0)
        .and_then(|d| {
            // Jika ada field relations di response, parse them.
            // Untuk saat ini, kita ambil dari raw_status atau return vec empty.
            None
        })
        .cloned()
        .unwrap_or_default();

    Ok(OnlineRegulationDetail {
        source_provider: PROVIDER_ID.to_string(),
        source_url: detail.data.get(0).and_then(|d| d.url.clone()).unwrap_or_default(),
        title: detail.data.get(0).map(|d| d.title.clone()).unwrap_or_default(),
        about,
        reg_type,
        number,
        year,
        enacted_date: None, // Discovery API /api/v1 tidak selalu menyertakan tanggal pengundangan.
        ln_info: None,
        tln_info: None,
        status,
        raw_status: None,
        pdf_url: None, // Discovery API hanya metadata, tidak menyediakan PDF langsung di sini.
        relations,
        has_judicial_review: false,
    })
}

// Struktur response untuk detail Pasal.id API.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct PasalDetailResult {
    status: String,
    data: Vec<PasalSearchHit>,
}

// ---------- Error handling: penanganan error API Pasal.id dalam Bahasa Indonesia ----------

pub fn describe_pasal_error(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "Koneksi ke Pasal.id API habisan waktu (timeout). Coba lagi atau buka di browser."
    } else if error.status() == Some(reqwest::StatusCode::UNAUTHORIZED)
        || error.status() == Some(reqwest::StatusCode::FORBIDDEN)
    {
        "Token akses Pasal.id tidak valid atau ditolak (401/403). Periksa pengaturan token Anda."
    } else if error.status() == Some(reqwest::StatusCode::TOO_MANY_REQUESTS) {
        "Batas kuota tercapai (429). Tunggu sebentar atau gunakan provider lain."
    } else if error.is_connect() {
        "Tidak dapat terhubung ke Pasal.id. Pastikan koneksi internet aktif."
    } else {
        format!("Gagal mengambil data dari Pasal.id: {}", error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const MOCK_SEARCH_RESPONSE: &str = r#"{
      "status": "success",
      "data": [
        {
          "id": "uu-no-1-tahun-2019",
          "title": "Undang-Undang Nomor 1 Tahun 2019 tentang Perubahan Kedua atas UU ITE",
          "type": "UU",
          "number": "1",
          "year": 2019,
          "status": "Berlaku",
          "url": "https://pasal.id/UU/1/2019",
          "pdf_url": None
        }
      ]
    }"#;

    const MOCK_SEARCH_RESPONSE_EMPTY: &str = r#"{
      "status": "success",
      "data": []
    }"#;

    const MOCK_DETAIL_RESPONSE: &str = r#"{
      "status": "success",
      "data": [
        {
          "id": "uu-no-1-tahun-2019",
          "title": "Undang-Undang Nomor 1 Tahun 2019 tentang Perubahan Kedua atas UU ITE",
          "type": "UU",
          "number": "1",
          "year": Some(2019),
          "status": "Berlaku",
          "url": "https://pasal.id/UU/1/2019",
          "about": "Perubahan kedua atas Undang-Undang Informasi dan Transaksi Elektronik"
        }
      ]
    }"#;

    #[test]
    fn test_mock_search_parsing() {
      let result: PasalSearchResult = serde_json::from_str(MOCK_SEARCH_RESPONSE).expect("valid json");
      assert_eq!(result.status, "success");
      assert_eq!(result.data.len(), 1);
      assert_eq!(result.data[0].title, "Undang-Undang Nomor 1 Tahun 2019 tentang Perubahan Kedua atas UU ITE");
      assert_eq!(result.data[0].number, "1");
      assert_eq!(result.data[0].year, Some(2019));
      assert_eq!(result.data[0].status, "Berlaku");
    }

    #[test]
    fn test_mock_search_empty() {
      let result: PasalSearchResult = serde_json::from_str(MOCK_SEARCH_RESPONSE_EMPTY).expect("valid json");
      assert_eq!(result.data.len(), 0);
    }

    #[test]
    fn test_describe_pasal_error_timeout() {
      let err = reqwest::Error::new(reqwest::ErrorKind::Timeout, "timeout");
      let msg = describe_pasal_error(&err);
      assert!(msg.contains("habisan waktu"));
    }

    #[test]
    fn test_describe_pasal_error_403() {
      let err = reqwest::Error::new(reqwest::Error::new(reqwest::ErrorKind::Http, "403 Forbidden"), "403 Forbidden");
      let msg = describe_pasal_error(&err);
      assert!(msg.contains("401/403"));
    }

    #[test]
    fn test_describe_pasal_error_429() {
      let err = reqwest::Error::new(reqwest::Error::new(reqwest::ErrorKind::Http, "429 Too Many Requests"), "429");
      let msg = describe_pasal_error(&err);
      assert!(msg.contains("429"));
    }

    #[test]
    fn test_mock_detail_parsing() {
      let result: PasalDetailResult = serde_json::from_str(MOCK_DETAIL_RESPONSE).expect("valid json");
      assert_eq!(result.data.len(), 1);
      assert_eq!(result.data[0].title, "Undang-Undang Nomor 1 Tahun 2019 tentang Perubahan Kedua atas UU ITE");
      assert_eq!(result.data[0].number, "1");
      assert_eq!(result.data[0].year, Some(2019));
      assert_eq!(result.data[0].about, "Perubahan kedua atas Undang-Undang Informasi dan Transaksi Elektronik");
    }
}