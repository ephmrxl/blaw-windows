// Provider utama: JDIH BPK (https://peraturan.bpk.go.id)
// Struktur HTML diverifikasi langsung pada 2026-12-28 terhadap:
// - Search: /Search?keywords=...&tentang=...&nomor=...&tahun=...&jenis=...
// - Detail: /Details/{id}/{slug}

use std::collections::HashSet;

use regex::Regex;

use super::{
    decode_html_entities, extract_type_number_year, fetch_html, map_blaw_status,
    normalizeIndonesianDate, normalizeTitle, parse_ln_tln_from_sumber, resolve_url,
    strip_tags, OnlineError, OnlineRegulationDetail, OnlineRelation, OnlineSearchItem,
    OnlineSearchQuery,
};

pub const PROVIDER_ID: &str = "bpk";
const BASE_URL: &str = "https://peraturan.bpk.go.id";

/// Pemetaan filter hierarki Blaw! ke parameter `jenis` JDIH BPK.
fn map_jenis_param(jenis: Option<&str>) -> Option<&'static str> {
    match jenis?.trim().to_lowercase().as_str() {
        "uud" => Some("7"),
        "tap-mpr" => Some("39"),
        "uu" => Some("8"),
        "perppu" => Some("9"),
        "pp" => Some("10"),
        "perpres" => Some("11"),
        "perda" => Some("18"),
        "permen" => Some("14"),
        _ => None,
    }
}

pub fn build_search_url(query: &OnlineSearchQuery) -> String {
    let mut url = reqwest::Url::parse(&format!("{BASE_URL}/Search")).expect("URL statis valid");
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("keywords", query.keywords.trim());
        pairs.append_pair("tentang", "");
        pairs.append_pair("nomor", query.nomor.as_deref().unwrap_or("").trim());
        pairs.append_pair("tahun", query.tahun.as_deref().unwrap_or("").trim());
        if let Some(jenis_id) = map_jenis_param(query.jenis.as_deref()) {
            pairs.append_pair("jenis", jenis_id);
        }
    }
    url.to_string()
}

pub async fn search(query: &OnlineSearchQuery) -> Result<Vec<OnlineSearchItem>, OnlineError> {
    let url = build_search_url(query);
    let html = fetch_html(&url, Some(url.clone())).await?;
    let items = parse_search_html(&html);
    Ok(items)
}

pub async fn fetch_detail(url: &str) -> Result<OnlineRegulationDetail, OnlineError> {
    let html = fetch_html(url, Some(url.to_string())).await?;
    parse_detail_html(&html, url).ok_or_else(|| {
        OnlineError::new(
            "parse_error",
            "Format halaman detail JDIH BPK tidak dapat dikenali atau sedang berubah. Buka langsung di browser.",
            Some(url.to_string()),
        )
    })
}

/// Parser HTML hasil pencarian JDIH BPK (murni, teruji via fixture unit test).
pub fn parse_search_html(html: &str) -> Vec<OnlineSearchItem> {
    let re_card_split = Regex::new(r#"(?s)<div class="card-body p-xl-10 p-8 d-flex">"#).unwrap();
    let re_header_link = Regex::new(
        r#"(?s)col-lg-8[^>]*>.*?<a[^>]*href="(/Details/\d+/[^"]+)"[^>]*>(.*?)</a>"#,
    )
    .unwrap();
    let re_any_detail = Regex::new(r#"href="(/Details/\d+/[^"]+)""#).unwrap();
    let re_about_link = Regex::new(
        r#"(?s)col-lg-10[^>]*>.*?<a[^>]*href="/Details/\d+/[^"]+"[^>]*>(.*?)</a>"#,
    )
    .unwrap();
    let re_status = Regex::new(r#"(?s)text-end[^>]*>.*?<span[^>]*class="text-muted"[^>]*>(.*?)</span>"#).unwrap();
    let re_pdf = Regex::new(r#"href="(/Download/\d+/[^"]+\.pdf)""#).unwrap();

    let mut seen = HashSet::new();
    let mut results = Vec::new();

    // Lewati segmen sebelum kartu hasil pertama.
    for chunk in re_card_split.split(html).skip(1) {
        let bounded = if chunk.len() > 25_000 {
            &chunk[..25_000]
        } else {
            chunk
        };

        let (href, heading_raw) = if let Some(cap) = re_header_link.captures(bounded) {
            (cap[1].to_string(), strip_tags(&cap[2]))
        } else if let Some(cap) = re_any_detail.captures(bounded) {
            (cap[1].to_string(), String::new())
        } else {
            continue;
        };

        if !seen.insert(href.clone()) {
            continue;
        }

        let about = re_about_link
            .captures(bounded)
            .map(|c| strip_tags(&c[1]))
            .filter(|s| !s.is_empty());

        let status_snippet = re_status
            .captures(bounded)
            .map(|c| strip_tags(&c[1]).trim_start_matches(['•', ' ']).trim().to_string())
            .filter(|s| !s.is_empty());

        let pdf_url = re_pdf
            .captures(bounded)
            .map(|c| resolve_url(BASE_URL, &c[1]));

        let (reg_type, number, year) = extract_type_number_year(&heading_raw);
        let title = match (&heading_raw, &about) {
            (h, Some(a)) if !h.is_empty() && !a.to_lowercase().contains("undang-undang") => {
                format!("{h} tentang {a}")
            }
            (h, _) if !h.is_empty() => h.clone(),
            (_, Some(a)) => a.clone(),
            _ => href.split('/').next_back().unwrap_or("Peraturan").to_string(),
        };
        let normalizedTitle = normalizeTitle(&title);

        results.push(OnlineSearchItem {
            source_provider: PROVIDER_ID.to_string(),
            source_url: resolve_url(BASE_URL, &href),
            title: normalizedTitle,
            about,
            reg_type,
            number,
            year,
            status_snippet,
            pdf_url,
        });

        if results.len() >= 25 {
            break;
        }
    }

    results
}

fn map_bpk_relation_type(heading: &str) -> &'static str {
    let lower = heading.to_lowercase();
    if lower.contains("dicabut sebagian") {
        "diubah_oleh"
    } else if lower.contains("mencabut sebagian") {
        "mengubah_sebagian"
    } else if lower.contains("dicabut dengan") || lower.contains("dicabut oleh") {
        "dicabut_oleh"
    } else if lower.contains("mencabut") {
        "mencabut"
    } else if lower.contains("diubah dengan") || lower.contains("diubah oleh") {
        "diubah_oleh"
    } else if lower.contains("mengubah") {
        "mengubah_sebagian"
    } else if lower.contains("melaksanakan") {
        "melaksanakan"
    } else {
        "diuji_mk"
    }
}

/// Parser HTML halaman detail peraturan JDIH BPK (murni, teruji via fixture unit test).
pub fn parse_detail_html(html: &str, source_url: &str) -> Option<OnlineRegulationDetail> {
    let re_row = Regex::new(
        r#"(?s)<div class="col-lg-3 fw-bold">\s*([^<]+?)\s*</div>\s*<div class="col-lg-9">(.*?)</div>"#,
    )
    .unwrap();

    let mut title = String::new();
    let mut reg_type = String::new();
    let mut number = String::new();
    let mut year: Option<i32> = None;
    let mut enacted_date: Option<String> = None;
    let mut ln_info: Option<String> = None;
    let mut tln_info: Option<String> = None;
    let mut raw_status: Option<String> = None;
    let mut has_meta = false;

    for cap in re_row.captures_iter(html) {
        has_meta = true;
        let label = strip_tags(&cap[1]).to_lowercase();
        let value = strip_tags(&cap[2]);
        if value.is_empty() {
            continue;
        }
        match label.as_str() {
            "judul" => title = value,
            "bentuk singkat" => reg_type = value,
            "bentuk" if reg_type.is_empty() => {
                let (parsed_type, _, _) = extract_type_number_year(&value);
                reg_type = parsed_type;
            }
            "nomor" => number = value,
            "tahun" => year = value.parse::<i32>().ok(),
            "tanggal pengundangan" => enacted_date = Some(normalizeIndonesianDate(&value)),
            "tanggal penetapan" if enacted_date.is_none() => enacted_date = Some(normalizeIndonesianDate(&value)),
            "sumber" => {
                let (ln, tln) = parse_ln_tln_from_sumber(&value);
                ln_info = ln;
                tln_info = tln;
            }
            "status" => raw_status = Some(value),
            _ => {}
        }
    }

    if !has_meta && title.is_empty() {
        return None;
    }

    if title.is_empty() {
        let re_title = Regex::new(r"(?s)<title>(.*?)</title>").unwrap();
        title = re_title
            .captures(html)
            .map(|c| strip_tags(&c[1]))
            .unwrap_or_else(|| "Peraturan".to_string());
    }

    if reg_type.is_empty() || number.is_empty() || year.is_none() {
        let (t, n, y) = extract_type_number_year(&title);
        if reg_type.is_empty() {
            reg_type = t;
        }
        if number.is_empty() {
            number = n;
        }
        if year.is_none() {
            year = y;
        }
    }

    let about = Regex::new(r"(?i)\btentang\s+(.+)$")
        .unwrap()
        .captures(&title)
        .map(|c| c[1].trim().to_string());

    // PDF download link pertama yang cocok `/Download/{id}/...pdf`.
    let pdf_url = Regex::new(r#"href="(/Download/\d+/[^"]+\.pdf)""#)
        .unwrap()
        .captures(html)
        .map(|c| resolve_url(BASE_URL, &c[1]));

    // Ekstraksi relasi dari blok heading `bg-light-primary p-4` (mis. "Diubah dengan :").
    let re_rel_block = Regex::new(
        r#"(?s)class="col-12 fw-semibold bg-light-primary p-4">\s*([^<]+?)\s*</div>\s*</div>\s*<div[^>]*>\s*<div[^>]*>\s*<ol[^>]*>(.*?)</ol>"#,
    )
    .unwrap();
    let re_li = Regex::new(r#"(?s)<li[^>]*>(.*?)</li>"#).unwrap();
    let re_link = Regex::new(r#"(?s)<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();

    let mut relations = Vec::new();
    for block in re_rel_block.captures_iter(html) {
        let heading = decode_html_entities(&block[1]).trim_end_matches(':').trim().to_string();
        if heading.is_empty() {
            continue;
        }
        let rel_type = map_bpk_relation_type(&heading);
        for li in re_li.captures_iter(&block[2]) {
            let li_html = &li[1];
            let (rel_url, link_text) = if let Some(a) = re_link.captures(li_html) {
                (Some(resolve_url(BASE_URL, &a[1])), strip_tags(&a[2]))
            } else {
                (None, String::new())
            };
            let full_text = strip_tags(li_html);
            let item_title = if full_text.is_empty() {
                link_text.clone()
            } else {
                full_text
            };
            if item_title.is_empty() {
                continue;
            }
            let (rt, num, yr) = extract_type_number_year(&link_text);
            relations.push(OnlineRelation {
                relation_type: rel_type.to_string(),
                label: heading.clone(),
                title: item_title,
                source_url: rel_url,
                reg_type: if rt.is_empty() { None } else { Some(rt) },
                number: if num.is_empty() { None } else { Some(num) },
                year: yr,
            });
        }
    }

    // Deteksi apakah ada bagian UJI MATERI (Putusan MK).
    let has_judicial_review = html.contains("UJI MATERI")
        && html.contains("/DownloadUjiMateri/");

    let status = map_blaw_status(raw_status.as_deref(), &relations, has_judicial_review);

    Some(OnlineRegulationDetail {
        source_provider: PROVIDER_ID.to_string(),
        source_url: source_url.to_string(),
        title,
        about,
        reg_type,
        number,
        year,
        enacted_date,
        ln_info,
        tln_info,
        status,
        raw_status,
        pdf_url,
        relations,
        has_judicial_review,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEARCH_FIXTURE: &str = r#"
    <div class="rounded-4">
      <div class="card-body p-xl-10 p-8 d-flex">
        <div class="flex-grow-1">
          <div class="row g-4 g-xl-9 mb-4">
            <div class="col-lg-8 fw-semibold fs-5">
              <a class="text-gray-600" href="/Details/37589/uu-no-11-tahun-2008">
                Undang-undang (UU) Nomor 11 Tahun 2008
              </a>
            </div>
            <div class="col-lg-4">
              <div class="text-end">
                <span class="text-muted">&#x2022; Berlaku mulai 16 tahun yang lalu</span>
              </div>
            </div>
          </div>
          <div class="g-4 g-xl-9 mb-4 row">
            <div class="col-lg-10 fs-2 fw-bold pe-4">
              <a href="/Details/37589/uu-no-11-tahun-2008">Informasi dan Transaksi Elektronik</a>
            </div>
          </div>
          <a href="/Download/26683/UU%20Nomor%2011%20Tahun%202008.pdf">Unduh PDF</a>
        </div>
      </div>
      <div class="card-body p-xl-10 p-8 d-flex">
        <div class="flex-grow-1">
          <div class="col-lg-8">
            <a href="/Details/274494/uu-no-1-tahun-2024">Undang-undang (UU) Nomor 1 Tahun 2024</a>
          </div>
          <div class="col-lg-10">
            <a href="/Details/274494/uu-no-1-tahun-2024">Perubahan Kedua atas UU ITE</a>
          </div>
        </div>
      </div>
    </div>
    "#;

    const DETAIL_FIXTURE: &str = r#"
    <html>
      <head><title>UU No. 11 Tahun 2008 tentang ITE</title></head>
      <body>
        <div class="container fs-6">
          <div class="row"><div class="col-lg-3 fw-bold">Judul</div><div class="col-lg-9">Undang-undang (UU) Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik</div></div>
          <div class="row"><div class="col-lg-3 fw-bold">Nomor</div><div class="col-lg-9">11</div></div>
          <div class="row"><div class="col-lg-3 fw-bold">Bentuk Singkat</div><div class="col-lg-9">UU</div></div>
          <div class="row"><div class="col-lg-3 fw-bold">Tahun</div><div class="col-lg-9">2008</div></div>
          <div class="row"><div class="col-lg-3 fw-bold">Tanggal Pengundangan</div><div class="col-lg-9"><span>21 April 2008</span></div></div>
          <div class="row"><div class="col-lg-3 fw-bold">Sumber</div><div class="col-lg-9">LN.2008/NO.58, TLN No.4843, LL SETNEG : 25 HLM</div></div>
          <div class="row"><div class="col-lg-3 fw-bold">Status</div><div class="col-lg-9">Berlaku</div></div>
        </div>
        <a href="/Download/26683/UU%20Nomor%2011%20Tahun%202008.pdf">Download</a>
        <div class="row mb-4">
          <div class="col-12 fw-semibold bg-light-primary p-4">Diubah dengan :</div>
        </div>
        <div class="row g-4 g-xl-9 mb-8">
          <div class="col-lg-12">
            <ol type="a">
              <li class="mb-4">
                <a class="text-danger" href="/Details/274494/uu-no-1-tahun-2024">UU No. 1 Tahun 2024</a>
                <span>tentang</span> Perubahan Kedua atas UU ITE
              </li>
            </ol>
          </div>
        </div>
        <h4>UJI MATERI</h4>
        <a href="/DownloadUjiMateri/37/20_PUU-XIV_2016.pdf">20/PUU-XIV/2016</a>
      </body>
    </html>
    "#;

    #[test]
    fn parses_bpk_search_results() {
        let items = parse_search_html(SEARCH_FIXTURE);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].source_provider, "bpk");
        assert_eq!(items[0].reg_type, "UU");
        assert_eq!(items[0].number, "11");
        assert_eq!(items[0].year, Some(2008));
        assert!(items[0].source_url.ends_with("/Details/37589/uu-no-11-tahun-2008"));
        assert!(items[0].pdf_url.as_deref().unwrap_or("").contains("/Download/26683/"));
        assert_eq!(items[0].status_snippet.as_deref(), Some("Berlaku mulai 16 tahun yang lalu"));
        // Item kedua tanpa pdf_url & status tetap aman.
        assert!(items[1].pdf_url.is_none());
        assert_eq!(items[1].year, Some(2024));
    }

    #[test]
    fn parses_bpk_detail_with_relations_and_status() {
        let detail = parse_detail_html(
            DETAIL_FIXTURE,
            "https://peraturan.bpk.go.id/Details/37589/uu-no-11-tahun-2008",
        )
        .expect("detail harus ter-parse");

        assert_eq!(detail.reg_type, "UU");
        assert_eq!(detail.number, "11");
        assert_eq!(detail.year, Some(2008));
        assert_eq!(detail.enacted_date.as_deref(), Some("2008-04-21"));
        assert_eq!(detail.ln_info.as_deref(), Some("LN.2008/NO.58"));
        assert_eq!(detail.tln_info.as_deref(), Some("TLN No.4843"));
        assert!(detail.has_judicial_review);
        assert_eq!(detail.relations.len(), 1);
        assert_eq!(detail.relations[0].relation_type, "diubah_oleh");
        assert_eq!(detail.relations[0].number.as_deref(), Some("1"));
        assert_eq!(detail.relations[0].year, Some(2024));
        // Fixture memuat UJI MATERI, sehingga status terpetakan ke "Terdampak Putusan MK".
        assert_eq!(detail.status, "Terdampak Putusan MK");
    }

    #[test]
    fn returns_none_for_invalid_detail_html() {
        assert!(parse_detail_html("<html><body>kosong</body></html>", "https://x").is_none());
    }
}
