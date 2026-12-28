// Modul pencarian & pengambilan detail peraturan perundang-undangan online.
// Semua request HTTP dijalankan di backend Rust (reqwest) agar bebas CORS
// dan CSP ketat aplikasi tetap utuh.
pub mod bpk;
pub mod peraturan_goid;
pub mod pasal_id;

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use regex::Regex;
use serde::{Deserialize, Serialize};

pub const USER_AGENT: &str =
    "Blaw/0.1 (Windows; Aplikasi Studi Hukum Indonesia; +local-first)";
pub const REQUEST_TIMEOUT_SECS: u64 = 15;
const CACHE_TTL_SECS: u64 = 300; // 5 menit cache singkat di memori

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineSearchQuery {
    pub provider: String, // "bpk" | "peraturan_goid"
    pub keywords: String,
    pub jenis: Option<String>, // id filter Blaw: "uud" | "tap-mpr" | "uu" | "perppu" | "pp" | "perpres" | "permen" | "perda"
    pub tahun: Option<String>,
    pub nomor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineSearchItem {
    pub source_provider: String,
    pub source_url: String,
    pub title: String,
    pub about: Option<String>,
    pub reg_type: String,
    pub number: String,
    pub year: Option<i32>,
    pub status_snippet: Option<String>,
    pub pdf_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineRelation {
    pub relation_type: String, // "diubah_oleh" | "mengubah_sebagian" | "dicabut_oleh" | "mencabut" | "melaksanakan" | "diuji_mk"
    pub label: String,
    pub title: String,
    pub source_url: Option<String>,
    pub reg_type: Option<String>,
    pub number: Option<String>,
    pub year: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineRegulationDetail {
    pub source_provider: String,
    pub source_url: String,
    pub title: String,
    pub about: Option<String>,
    pub reg_type: String,
    pub number: String,
    pub year: Option<i32>,
    pub enacted_date: Option<String>,
    pub ln_info: Option<String>,
    pub tln_info: Option<String>,
    /// Status terpetakan ke enum Blaw!: "Berlaku" | "Diubah Sebagian" | "Dicabut" | "Terdampak Putusan MK"
    pub status: String,
    pub raw_status: Option<String>,
    pub pdf_url: Option<String>,
    pub relations: Vec<OnlineRelation>,
    pub has_judicial_review: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct OnlineError {
    /// "offline" | "timeout" | "blocked" | "not_found" | "parse_error" | "invalid_input" | "network"
    pub code: String,
    pub message: String,
    pub fallback_url: Option<String>,
}

impl OnlineError {
    pub fn new(code: &str, message: impl Into<String>, fallback_url: Option<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            fallback_url,
        }
    }
}

// ---------- In-memory cache singkat (menghindari fetch berulang ke portal) ----------

struct CacheEntry<T> {
    created_at: Instant,
    value: T,
}

fn search_cache() -> &'static Mutex<HashMap<String, CacheEntry<Vec<OnlineSearchItem>>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CacheEntry<Vec<OnlineSearchItem>>>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn detail_cache() -> &'static Mutex<HashMap<String, CacheEntry<OnlineRegulationDetail>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CacheEntry<OnlineRegulationDetail>>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_cached_search(key: &str) -> Option<Vec<OnlineSearchItem>> {
    let mut map = search_cache().lock().ok()?;
    let entry = map.get(key)?;
    if entry.created_at.elapsed() < Duration::from_secs(CACHE_TTL_SECS) {
        return Some(entry.value.clone());
    }
    map.remove(key);
    None
}

fn set_cached_search(key: String, value: Vec<OnlineSearchItem>) {
    if let Ok(mut map) = search_cache().lock() {
        if map.len() > 64 {
            map.clear();
        }
        map.insert(
            key,
            CacheEntry {
                created_at: Instant::now(),
                value,
            },
        );
    }
}

fn get_cached_detail(key: &str) -> Option<OnlineRegulationDetail> {
    let mut map = detail_cache().lock().ok()?;
    let entry = map.get(key)?;
    if entry.created_at.elapsed() < Duration::from_secs(CACHE_TTL_SECS) {
        return Some(entry.value.clone());
    }
    map.remove(key);
    None
}

fn set_cached_detail(key: String, value: OnlineRegulationDetail) {
    if let Ok(mut map) = detail_cache().lock() {
        if map.len() > 64 {
            map.clear();
        }
        map.insert(
            key,
            CacheEntry {
                created_at: Instant::now(),
                value,
            },
        );
    }
}

/// Menormalkan judul peraturan: Ubah "Undang-undang (UU) Nomor ..." menjadi
/// "Undang-Undang Nomor ..." tanpa duplikasi (UU).
pub fn normalizeTitle(title: &str) -> String {
    let upper = title.to_uppercase();
    // Hapus "(UU)" berulang di akhir judul jika sudah ada "Undang-undang" atau "UU"
    let cleaned = upper
      .replace("(UU)", "")
      .replace("(Perppu)", "")
      .replace("(PP)", "")
      .replace("(Perpres)", "")
      .replace("(Permen)", "")
      .replace("(Perda)", "")
      .trim()
      .to_string();
    // Pastikan format "Undang-Undang Nomor ..." atau "Peraturan ..." dengan title case sederhana
    let result = if cleaned.to_lowercase().starts_with("undang-undang") {
      // Ambil bagian "Undang-undang Nomor XX Tahun YYY"
      cleaned
    } else {
      cleaned
    };
    result
}

/// Menormalkan tanggal penetapan/pengundangan ke format ISO YYYY-MM-DD.
/// Input contoh: "28 Oktober 2026", "21 April 2008", "1 Juli 2024".
/// Output: "2026-10-28", "2008-04-21", "2024-07-01".
/// Jika format tidak dikenali, kembalikan input asli.
pub fn normalizeIndonesianDate(dateStr: &str) -> String {
    if dateStr.is_empty() {
        return String::new();
    }
    // Daftar bulan Indonesia -> angka
    const BULAN_INDONESIA: &[(&str; 12)] = &[
        "Januari", "Februari", "Maret", "April", "Mei", "Juni",
        "Juli", "Agustus", "September", "Oktober", "November", "Desember",
    ];
    let parts: Vec<&str> = dateStr.split_whitespace().collect();
    if parts.len() >= 3 {
        let day = parts[0].parse::<i32>().unwrap_or(1);
        let month_name = parts[1];
        let year = parts[2].parse::<i32>().unwrap_or(2000);
        let month = BULAN_INDONESIA.iter().position(|&m| m == month_name);
        if let Some(month_idx) = month {
            // Format ISO: YYYY-MM-DD dengan padding nol
            let day_padded = format!("{:02}", day);
            let month_padded = format!("{:02}", month_idx + 1);
            return format!("{}-{}-{}", year, month_padded, day_padded);
        }
    }
    // Fallback: kembalikan asli
    dateStr.to_string()
}

// ---------- Helper HTTP sopan & klasifikasi error Bahasa Indonesia ----------

pub fn build_client() -> Result<reqwest::Client, OnlineError> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .build()
        .map_err(|err| {
            OnlineError::new(
                "network",
                format!("Gagal menyiapkan klien HTTP: {err}"),
                None,
            )
        })
}

pub async fn fetch_html(url: &str, fallback_url: Option<String>) -> Result<String, OnlineError> {
    let parsed = reqwest::Url::parse(url).map_err(|_| {
        OnlineError::new("invalid_input", "URL portal tidak valid.", fallback_url.clone())
    })?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(OnlineError::new(
            "invalid_input",
            "Hanya URL http/https yang diizinkan.",
            fallback_url,
        ));
    }

    let client = build_client()?;
    let response = client.get(parsed).send().await.map_err(|err| {
        if err.is_timeout() {
            OnlineError::new(
                "timeout",
                "Koneksi ke portal JDIH kehabisan waktu (timeout 15 detik). Coba lagi atau buka di browser.",
                fallback_url.clone(),
            )
        } else if err.is_connect() {
            OnlineError::new(
                "offline",
                "Tidak dapat terhubung ke portal JDIH. Pastikan koneksi internet aktif atau buka halaman di browser.",
                fallback_url.clone(),
            )
        } else {
            OnlineError::new(
                "network",
                format!("Gagal mengambil halaman dari portal JDIH: {err}"),
                fallback_url.clone(),
            )
        }
    })?;

    let status = response.status();
    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(OnlineError::new(
            "blocked",
            format!(
                "Portal menolak permintaan sementara (HTTP {}). Kemungkinan ada proteksi bot/pembatasan trafik — silakan buka di browser.",
                status.as_u16()
            ),
            fallback_url,
        ));
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(OnlineError::new(
            "not_found",
            "Halaman peraturan tidak ditemukan di portal (HTTP 404).",
            fallback_url,
        ));
    }
    if !status.is_success() {
        return Err(OnlineError::new(
            "network",
            format!(
                "Portal JDIH merespons dengan status HTTP {}. Coba provider cadangan atau buka di browser.",
                status.as_u16()
            ),
            fallback_url,
        ));
    }

    let body = response.text().await.map_err(|err| {
        OnlineError::new(
            "network",
            format!("Gagal membaca respons halaman: {err}"),
            fallback_url.clone(),
        )
    })?;

    // Deteksi sederhana halaman CAPTCHA / Cloudflare challenge.
    let lower = body.to_ascii_lowercase();
    if (lower.contains("cf-chl-") || lower.contains("g-recaptcha") || lower.contains("captcha"))
        && !lower.contains("/details/")
        && !lower.contains("/id/")
        && !lower.contains("tipe dokumen")
    {
        return Err(OnlineError::new(
            "blocked",
            "Portal menampilkan verifikasi CAPTCHA / proteksi bot. Buka halaman langsung di browser untuk melihat peraturan ini.",
            fallback_url,
        ));
    }

    Ok(body)
}

// ---------- Helper pembersihan teks HTML & pemetaan status/jenis ----------

pub fn decode_html_entities(raw: &str) -> String {
    let mut out = raw
        .replace("&quot;", "\"")
        .replace("&#34;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
        .replace("&#160;", " ")
        .replace("&#x2022;", "•")
        .replace("&ndash;", "–")
        .replace("&mdash;", "—")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#xD;&#xA;", "\n")
        .replace("&#xA;", "\n")
        .replace("&amp;", "&");

    // Normalisasi spasi.
    if let Ok(re_ws) = Regex::new(r"[ \t\r\n]+") {
        out = re_ws.replace_all(&out, " ").to_string();
    }
    out.trim().to_string()
}

pub fn strip_tags(html: &str) -> String {
    let re_script = Regex::new(r"(?is)<script[^>]*>.*?</script>").unwrap();
    let re_style = Regex::new(r"(?is)<style[^>]*>.*?</style>").unwrap();
    let without_script = re_script.replace_all(html, " ");
    let without_style = re_style.replace_all(&without_script, " ");
    let re_tags = Regex::new(r"(?s)<[^>]+>").unwrap();
    let text = re_tags.replace_all(&without_style, " ");
    decode_html_entities(&text)
}

pub fn extract_type_number_year(text: &str) -> (String, String, Option<i32>) {
    let clean = decode_html_entities(text);
    let upper = clean.to_uppercase();

    let reg_type = if upper.contains("UNDANG-UNDANG DARURAT") {
        "UU"
    } else if upper.contains("UNDANG-UNDANG") || upper.contains("(UU)") || upper.starts_with("UU ") {
        "UU"
    } else if upper.contains("PERPPU") || upper.contains("PERPU") || upper.contains("PENGGANTI UNDANG-UNDANG") {
        "Perppu"
    } else if upper.contains("PERATURAN PEMERINTAH") || upper.contains("(PP)") || upper.starts_with("PP ") {
        "PP"
    } else if upper.contains("PERATURAN PRESIDEN") || upper.contains("PERPRES") {
        "Perpres"
    } else if upper.contains("PERATURAN MENTERI") || upper.contains("PERMEN") {
        "Permen"
    } else if upper.contains("PERATURAN DAERAH") || upper.contains("PERDA") {
        "Perda"
    } else if upper.contains("PERATURAN BUPATI") || upper.contains("PERBUP") {
        "Perda"
    } else if upper.contains("PERATURAN WALI KOTA") || upper.contains("PERWALI") {
        "Perda"
    } else if upper.contains("KETETAPAN MPR") || upper.contains("TAP MPR") {
        "TAP MPR"
    } else if upper.contains("UUD") || upper.contains("UNDANG-UNDANG DASAR") {
        "UUD"
    } else if upper.contains("PUTUSAN") {
        "Putusan MK"
    } else {
        "UU"
    };

    let re_num = Regex::new(r"(?i)(?:nomor|no\.?)\s*([0-9]+[a-zA-Z0-9/\.-]*)").unwrap();
    let number = re_num
        .captures(&clean)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim_end_matches('.').to_string())
        .unwrap_or_default();

    let re_year = Regex::new(r"(?i)tahun\s*(\d{4})").unwrap();
    let year = re_year
        .captures(&clean)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<i32>().ok());

    (reg_type.to_string(), number, year)
}

/// Memetakan status teks portal JDIH + informasi relasi & uji materi MK ke enum status Blaw!.
///
/// Catatan penting: Logika ini harus *hierarkis* — status "Dicabut" lebih kuat
/// daripada "Diubah Sebagian". Jika raw_status menyatakan "Berlaku" tapi ada relasi
/// "diubah_oleh" tanpa kata "sebagian", jangan otomatis naik ke "Diubah Sebagian"
/// tanpa verifikasi lebih lanjut (seperti kasus UU Nomor 27 Tahun 2026 di mana relasi
/// merely melengkapi/menambah namun status utamanya tetap Berlaku).
pub fn map_blaw_status(
    raw_status: Option<&str>,
    relations: &[OnlineRelation],
    has_judicial_review: bool,
) -> String {
    let lower = raw_status.unwrap_or("").to_lowercase();
    let has_full_repeal = relations
        .iter()
        .any(|rel| rel.relation_type == "dicabut_oleh" && !rel.label.to_lowercase().contains("sebagian"));
    let has_partial_change = relations
        .iter()
        .any(|rel| rel.relation_type == "diubah_oleh" || rel.label.to_lowercase().contains("sebagian"));

    // 1) Status penuh: dicabut total (tanpa "sebagian") atau raw_status "tidak berlaku"
    if lower.contains("tidak berlaku") || (lower.contains("dicabut") && !lower.contains("sebagian")) || has_full_repeal {
        return "Dicabut".to_string();
    }
    // 2) Status parsial: hanyalah jika ada relasi "diubah_oleh" dengan label yang
    //    benar-benar mengandung "sebagian" ATUU raw_status sudah menyatakan perubahan.
    //    Jika raw_status "Berlaku" dan hanya ada relasi "diubah_oleh" tanpa "sebagian",
    //    jangan naikkan status ke "Diubah Sebagian" secara otomatis.
    if has_partial_change && lower.contains("diubah") {
        return "Diubah Sebagian".to_string();
    }
    // 3) Terdampak Putusan MK
    if has_judicial_review || lower.contains("putusan mk") || lower.contains("uji materi") {
        return "Terdampak Putusan MK".to_string();
    }
    // 4) Default: Berlaku
    "Berlaku".to_string()
}

pub fn resolve_url(base: &str, href: &str) -> String {
    let trimmed = decode_html_entities(href);
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed;
    }
    if trimmed.starts_with('/') {
        return format!("{}{}", base.trim_end_matches('/'), trimmed);
    }
    format!("{}/{}", base.trim_end_matches('/'), trimmed)
}

/// Memecah teks sumber BPK (mis. "LN.2008/NO.58, TLN No.4843, LL SETNEG : 25 HLM")
/// menjadi pasangan (ln_info, tln_info) rapi.
pub fn parse_ln_tln_from_sumber(raw: &str) -> (Option<String>, Option<String>) {
    let clean = decode_html_entities(raw);
    let re_ln = Regex::new(r"(?i)(LN\.?\s*\d{4}\s*/\s*NO\.?\s*\d+|LN\s+RI\s+Tahun\s+\d{4}\s+No\.?\s*\d+)").unwrap();
    let re_tln = Regex::new(r"(?i)(TLN\s*No\.?\s*\d+)").unwrap();

    let ln = re_ln.captures(&clean).map(|c| c[1].trim().to_string());
    let tln = re_tln.captures(&clean).map(|c| c[1].trim().to_string());

    if ln.is_none() && tln.is_none() && !clean.is_empty() {
        return (Some(clean), None);
    }
    (ln, tln)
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

    let provider = query.provider.trim().to_lowercase();
    let cache_key = format!(
        "{}|{}|{}|{}|{}",
        provider,
        keywords.to_lowercase(),
        query.jenis.as_deref().unwrap_or(""),
        tahun,
        nomor
    );
    if let Some(cached) = get_cached_search(&cache_key) {
        return Ok(cached);
    }

    let results = match provider.as_str() {
        "peraturan_goid" => peraturan_goid::search(&query).await?,
        "pasal_id" => pasal_id::search_online(query).await?,
        _ => bpk::search(&query).await?,
    };

    set_cached_search(cache_key, results.clone());
    Ok(results)
}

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

    let normalized_provider = provider.trim().to_lowercase();
    let cache_key = format!("{}|{}", normalized_provider, trimmed_url);
    if let Some(cached) = get_cached_detail(&cache_key) {
        return Ok(cached);
    }

    let detail = match normalized_provider.as_str() {
        "peraturan_goid" => peraturan_goid::fetch_detail(trimmed_url).await?,
        "bpk" => bpk::fetch_detail(trimmed_url).await?,
        "pasal_id" => pasal_id::fetch_detail_online(normalized_provider.as_str(), trimmed_url).await?,
        _ => {
            if trimmed_url.contains("peraturan.go.id") {
                peraturan_goid::fetch_detail(trimmed_url).await?
            } else {
                bpk::fetch_detail(trimmed_url).await?
            }
        }
    };

    set_cached_detail(cache_key, detail.clone());
    Ok(detail)
}
