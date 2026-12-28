// Provider cadangan: Peraturan.go.id (Kemenkumham RI — https://peraturan.go.id)
// Struktur HTML diverifikasi langsung pada 2026-12-28 terhadap:
// - Search: /cariglobal?PeraturanSearch[idglobal]=...
// - Detail: /id/{slug}

use std::collections::HashSet;

use regex::Regex;

use super::{
    extract_type_number_year, fetch_html, map_blaw_status, normalizeIndonesianDate,
    normalizeTitle, resolve_url, strip_tags, OnlineError, OnlineRegulationDetail, OnlineRelation,
    OnlineSearchItem, OnlineSearchQuery,
};

pub const PROVIDER_ID: &str = "peraturan_goid";
const BASE_URL: &str = "https://peraturan.go.id";

pub fn build_search_url(query: &OnlineSearchQuery) -> String {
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
    let mut url =
        reqwest::Url::parse(&format!("{BASE_URL}/cariglobal")).expect("URL statis valid");
    url.query_pairs_mut()
        .append_pair("PeraturanSearch[idglobal]", &combined);
    url.to_string()
}

pub async fn search(query: &OnlineSearchQuery) -> Result<Vec<OnlineSearchItem>, OnlineError> {
    let url = build_search_url(query);
    let html = fetch_html(&url, Some(url.clone())).await?;
    Ok(parse_search_html(&html))
}

pub async fn fetch_detail(url: &str) -> Result<OnlineRegulationDetail, OnlineError> {
    let html = fetch_html(url, Some(url.to_string())).await?;
    parse_detail_html(&html, url).ok_or_else(|| {
        OnlineError::new(
            "parse_error",
            "Format halaman detail peraturan.go.id tidak dapat dikenali atau sedang berubah. Buka langsung di browser.",
            Some(url.to_string()),
        )
    })
}

/// Parser HTML hasil pencarian `/cariglobal` peraturan.go.id.
pub fn parse_search_html(html: &str) -> Vec<OnlineSearchItem> {
    let re_card = Regex::new(r#"(?s)<div class="strip grid">"#).unwrap();
    let re_link =
        Regex::new(r##"(?s)<a[^>]*href="(/id/[^"#]+)"[^>]*title="lihat detail"[^>]*>(.*?)</a>"##)
            .unwrap();
    let re_any_id = Regex::new(r##"(?s)<a[^>]*href="(/id/[^"#]+)"[^>]*>(.*?)</a>"##).unwrap();
    let re_p = Regex::new(r#"(?s)<p[^>]*>(.*?)</p>"#).unwrap();
    let re_pdf = Regex::new(r#"href="(/files/[^"]+\.pdf)""#).unwrap();

    let mut seen = HashSet::new();
    let mut results = Vec::new();

    for chunk in re_card.split(html).skip(1) {
        let bounded = if chunk.len() > 15_000 {
            &chunk[..15_000]
        } else {
            chunk
        };

        let (href, about_raw) = if let Some(cap) = re_link.captures(bounded) {
            (cap[1].to_string(), strip_tags(&cap[2]))
        } else if let Some(cap) = re_any_id.captures(bounded) {
            (cap[1].to_string(), strip_tags(&cap[2]))
        } else {
            continue;
        };

        if !seen.insert(href.clone()) {
            continue;
        }

        let first_p = re_p.captures(bounded).map(|c| strip_tags(&c[1])).unwrap_or_default();
        let (reg_type, number, year) = extract_type_number_year(&first_p);
        let pdf_url = re_pdf
            .captures(bounded)
            .map(|c| resolve_url(BASE_URL, &c[1]));

        let title = if !first_p.is_empty() && !about_raw.is_empty() {
            format!("{first_p} tentang {about_raw}")
        } else if !about_raw.is_empty() {
            about_raw.clone()
        } else {
            first_p.clone()
        };
        let normalizedTitle = normalizeTitle(&title);

        results.push(OnlineSearchItem {
            source_provider: PROVIDER_ID.to_string(),
            source_url: resolve_url(BASE_URL, &href),
            title: normalizedTitle,
            about: if about_raw.is_empty() {
                None
            } else {
                Some(about_raw)
            },
            reg_type,
            number,
            year,
            status_snippet: None,
            pdf_url,
        });

        if results.len() >= 25 {
            break;
        }
    }

    results
}

fn map_goid_relation_type(heading: &str) -> &'static str {
    let lower = heading.to_lowercase();
    if lower.contains("dicabut oleh") || lower.contains("dicabut dengan") {
        "dicabut_oleh"
    } else if lower.contains("mencabut") {
        "mencabut"
    } else if lower.contains("diubah oleh") || lower.contains("diubah dengan") {
        "diubah_oleh"
    } else if lower.contains("mengubah") {
        "mengubah_sebagian"
    } else if lower.contains("dilaksanakan") || lower.contains("melaksanakan") {
        "melaksanakan"
    } else {
        "diuji_mk"
    }
}

/// Parser HTML halaman detail `/id/{slug}` peraturan.go.id.
pub fn parse_detail_html(html: &str, source_url: &str) -> Option<OnlineRegulationDetail> {
    let re_tr = Regex::new(r#"(?s)<tr[^>]*>\s*<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>\s*</tr>"#)
        .unwrap();

    let mut reg_type = String::new();
    let mut number = String::new();
    let mut year: Option<i32> = None;
    let mut about: Option<String> = None;
    let mut enacted_date: Option<String> = None;
    let mut raw_status: Option<String> = None;
    let mut ln_year: Option<String> = None;
    let mut ln_num: Option<String> = None;
    let mut tln_num: Option<String> = None;
    let mut pdf_url: Option<String> = None;
    let mut has_meta = false;

    for cap in re_tr.captures_iter(html) {
        has_meta = true;
        let label = strip_tags(&cap[1]).to_lowercase();
        let value_html = &cap[2];
        let value = strip_tags(value_html);

        match label.as_str() {
            "jenis/bentuk peraturan" => {
                let (t, _, _) = extract_type_number_year(&value);
                reg_type = t;
            }
            "nomor" => number = value,
            "tahun" => year = value.parse::<i32>().ok(),
            "tentang" if !value.is_empty() => about = Some(value),
            "tanggal pengundangan" if !value.is_empty() => enacted_date = Some(normalizeIndonesianDate(value)),
            "ditetapkan tanggal" if enacted_date.is_none() && !value.is_empty() => {
                enacted_date = Some(normalizeIndonesianDate(value))
            }
            "status" if !value.is_empty() => raw_status = Some(value),
            "tahun pengundangan" if !value.is_empty() => ln_year = Some(value),
            "nomor pengundangan" if !value.is_empty() => ln_num = Some(value),
            "nomor tambahan" if !value.is_empty() => tln_num = Some(value),
            "dokumen peraturan" => {
                if let Some(pdf_cap) = Regex::new(r#"href="([^"]+\.pdf)""#).unwrap().captures(value_html)
                {
                    pdf_url = Some(resolve_url(BASE_URL, &pdf_cap[1]));
                }
            }
            _ => {}
        }
    }

    if !has_meta {
        return None;
    }

    let ln_info = match (&ln_year, &ln_num) {
        (Some(y), Some(n)) => Some(format!("LN.{y}/NO.{n}")),
        _ => None,
    };
    let tln_info = tln_num.map(|n| format!("TLN No.{n}"));

    let base_label = match reg_type.as_str() {
        "UU" => "Undang-Undang",
        "PP" => "Peraturan Pemerintah",
        "Perpres" => "Peraturan Presiden",
        "Perppu" => "Perppu",
        "Permen" => "Peraturan Menteri",
        "Perda" => "Peraturan Daerah",
        other => other,
    };
    let title = match (&number, year, &about) {
        (n, Some(y), Some(a)) if !n.is_empty() => format!("{base_label} Nomor {n} Tahun {y} tentang {a}"),
        (n, Some(y), None) if !n.is_empty() => format!("{base_label} Nomor {n} Tahun {y}"),
        _ => about.clone().unwrap_or_else(|| "Peraturan".to_string()),
    };

    // Ekstraksi relasi di blok "Hubungan Antar Peraturan".
    let mut relations = Vec::new();
    let re_rel_section =
        Regex::new(r#"(?s)<b>([^<]+?)\s*:</b>\s*<br>\s*<ul[^>]*>(.*?)</ul>"#).unwrap();
    let re_li = Regex::new(r#"(?s)<li[^>]*>(.*?)</li>"#).unwrap();
    let re_a = Regex::new(r#"(?s)<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();

    for block in re_rel_section.captures_iter(html) {
        let heading = strip_tags(&block[1]);
        let rel_type = map_goid_relation_type(&heading);
        for li in re_li.captures_iter(&block[2]) {
            let li_html = &li[1];
            let (rel_url, link_text) = if let Some(a) = re_a.captures(li_html) {
                (Some(resolve_url(BASE_URL, &a[1])), strip_tags(&a[2]))
            } else {
                (None, String::new())
            };
            let full = strip_tags(li_html);
            if full.is_empty() {
                continue;
            }
            let (rt, num, yr) = extract_type_number_year(&link_text);
            relations.push(OnlineRelation {
                relation_type: rel_type.to_string(),
                label: heading.clone(),
                title: full,
                source_url: rel_url,
                reg_type: if rt.is_empty() { None } else { Some(rt) },
                number: if num.is_empty() { None } else { Some(num) },
                year: yr,
            });
        }
    }

    let status = map_blaw_status(raw_status.as_deref(), &relations, false);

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
        has_judicial_review: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEARCH_FIXTURE: &str = r#"
    <div class="col-md-12">
      <div class="strip grid">
        <div class="wrapper">
          <p>Undang-Undang Nomor 1 Tahun 2024</p>
          <p><a href="/id/uu-no-1-tahun-2024" title="lihat detail" data-pjax="0">PERUBAHAN KEDUA ATAS <MARK>UU</MARK> ITE</a></p>
        </div>
        <ul><li>Dokumen: <a href="/files/uu-no-1-tahun-2024.pdf">PDF</a></li></ul>
      </div>
    </div>
    "#;

    const DETAIL_FIXTURE: &str = r#"
    <table id="w2">
      <tr><th>Jenis/Bentuk Peraturan</th><td>UNDANG-UNDANG</td></tr>
      <tr><th>Nomor</th><td>11</td></tr>
      <tr><th>Tahun</th><td>2008</td></tr>
      <tr><th>Tentang</th><td>INFORMASI DAN TRANSAKSI ELEKTRONIK</td></tr>
      <tr><th>Tanggal Pengundangan</th><td>21 April 2008</td></tr>
      <tr><th>Status</th><td>Berlaku</td></tr>
      <tr><th>Dokumen Peraturan</th><td><a href="/files/UU+11+Tahun+2008.pdf">PDF</a></td></tr>
    </table>
    <table id="w3">
      <tr><th>Tahun Pengundangan</th><td>2008</td></tr>
      <tr><th>Nomor Pengundangan</th><td>58</td></tr>
      <tr><th>Nomor Tambahan</th><td>4843</td></tr>
    </table>
    <b>Diubah Oleh :</b><br><ul>
      <li><a href="/id/uu-no-1-tahun-2024" title="lihat detail">Undang-Undang Nomor 1 Tahun 2024</a> Tentang Perubahan Kedua</li>
    </ul>
    "#;

    #[test]
    fn parses_goid_search_and_detail() {
        let items = parse_search_html(SEARCH_FIXTURE);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].number, "1");
        assert_eq!(items[0].year, Some(2024));
        assert!(items[0].pdf_url.as_deref().unwrap_or("").ends_with("/files/uu-no-1-tahun-2024.pdf"));

        let detail = parse_detail_html(DETAIL_FIXTURE, "https://peraturan.go.id/id/uu-no-11-tahun-2008")
            .expect("detail harus ter-parse");
        assert_eq!(detail.ln_info.as_deref(), Some("LN.2008/NO.58"));
        assert_eq!(detail.tln_info.as_deref(), Some("TLN No.4843"));
        assert_eq!(detail.relations.len(), 1);
        assert_eq!(detail.relations[0].relation_type, "diubah_oleh");
        assert_eq!(detail.status, "Diubah Sebagian");
    }
}
