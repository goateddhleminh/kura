use crate::db::DbState;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::collections::HashMap;
use std::time::Duration;

pub const FAVICON_KEY_PREFIX: &str = "favicon_v1:";
const MAX_FAVICON_BYTES: usize = 256 * 1024;
const MIN_FAVICON_BYTES: usize = 16;

/// Normalize and strictly validate a public domain hostname to prevent SSRF or invalid URLs.
pub fn normalize_public_domain(raw: &str) -> Option<String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    let without_www = trimmed.strip_prefix("www.").unwrap_or(&trimmed);
    if without_www.is_empty()
        || without_www.len() > 253
        || !without_www.contains('.')
        || without_www == "localhost"
        || without_www.ends_with(".local")
        || without_www.starts_with('.')
        || without_www.ends_with('.')
        || without_www.contains("..")
    {
        return None;
    }
    if !without_www
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
    {
        return None;
    }
    // Reject bare IPv4 literals
    if without_www
        .split('.')
        .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    Some(without_www.to_string())
}

/// Detect safe raster/icon MIME type from magic bytes.
pub fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < MIN_FAVICON_BYTES || bytes.len() > MAX_FAVICON_BYTES {
        return None;
    }
    // PNG
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    // JPEG
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    // WebP
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    // GIF
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    // ICO (00 00 01 00)
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some("image/x-icon");
    }
    None
}

pub fn load_all_cached_favicons(db: &DbState) -> Result<HashMap<String, String>, String> {
    let entries = db.load_settings_with_prefix(FAVICON_KEY_PREFIX)?;
    let mut out = HashMap::with_capacity(entries.len());
    for (key, value) in entries {
        if let Some(domain) = key.strip_prefix(FAVICON_KEY_PREFIX) {
            if value.starts_with("data:image/") {
                out.insert(domain.to_string(), value);
            }
        }
    }
    Ok(out)
}

pub fn load_cached_favicon(db: &DbState, domain: &str) -> Result<Option<String>, String> {
    let Some(normalized) = normalize_public_domain(domain) else {
        return Ok(None);
    };
    let key = format!("{FAVICON_KEY_PREFIX}{normalized}");
    if let Some(val) = db.load_setting(&key)? {
        if val.starts_with("data:image/") {
            return Ok(Some(val));
        }
    }
    Ok(None)
}

pub fn save_cached_favicon(db: &DbState, domain: &str, data_url: &str) -> Result<(), String> {
    let Some(normalized) = normalize_public_domain(domain) else {
        return Err("Invalid public domain".to_string());
    };
    if !data_url.starts_with("data:image/") {
        return Err("Invalid favicon data URL".to_string());
    }
    let key = format!("{FAVICON_KEY_PREFIX}{normalized}");
    db.save_setting(&key, data_url)
}

pub async fn fetch_and_persist_favicon(
    db: &DbState,
    domain: &str,
) -> Result<Option<String>, String> {
    let Some(normalized) = normalize_public_domain(domain) else {
        return Ok(None);
    };

    // 1. Permanent local SQLite cache hit (0ms, works 100% offline forever)
    if let Some(cached) = load_cached_favicon(db, &normalized)? {
        return Ok(Some(cached));
    }

    // 2. Fetch natively via HTTPS (no WebView2 CORS restriction) and persist permanently
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent("VaultKeyDesktop/0.1")
        .build()
        .map_err(|e| format!("HTTP client init failed: {e}"))?;

    let candidates = [
        format!("https://www.google.com/s2/favicons?domain={normalized}&sz=64"),
        format!("https://icons.duckduckgo.com/ip3/{normalized}.ico"),
        format!("https://{normalized}/favicon.ico"),
    ];

    for url in candidates {
        let Ok(resp) = client.get(&url).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        if let Some(mime) = detect_image_mime(&bytes) {
            let data_url = format!("data:{mime};base64,{}", STANDARD.encode(&bytes));
            let _ = save_cached_favicon(db, &normalized, &data_url);
            return Ok(Some(data_url));
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_filters_domains() {
        assert_eq!(
            normalize_public_domain("  WWW.Chess.COM "),
            Some("chess.com".to_string())
        );
        assert_eq!(
            normalize_public_domain("store.steampowered.com"),
            Some("store.steampowered.com".to_string())
        );
        assert_eq!(normalize_public_domain("localhost"), None);
        assert_eq!(normalize_public_domain("127.0.0.1"), None);
        assert_eq!(normalize_public_domain("intranet.local"), None);
        assert_eq!(normalize_public_domain("chess.com/login"), None);
    }

    #[test]
    fn detects_magic_bytes_and_persists_permanently_in_sqlite() {
        let png_bytes = [
            0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, b'I', b'H', b'D', b'R',
        ];
        assert_eq!(detect_image_mime(&png_bytes), Some("image/png"));
        assert_eq!(detect_image_mime(b"<html>not an image</html>"), None);

        let db = DbState::open_in_memory().expect("open in-memory db");
        let data_url = format!("data:image/png;base64,{}", STANDARD.encode(png_bytes));
        save_cached_favicon(&db, "www.chess.com", &data_url).expect("save favicon");

        assert_eq!(
            load_cached_favicon(&db, "chess.com").expect("load single"),
            Some(data_url.clone())
        );
        let all = load_all_cached_favicons(&db).expect("load all");
        assert_eq!(all.get("chess.com"), Some(&data_url));
    }
}
