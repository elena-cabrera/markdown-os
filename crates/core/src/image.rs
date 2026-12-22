//! Image types, names and `src` values. File access stays in `workspace.rs`.

use std::time::{SystemTime, UNIX_EPOCH};

use crate::error::{Error, ErrorCode, Result};
use crate::path::extension;

pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

/// Folder under the workspace root that receives pasted and dropped images.
pub const IMAGES_DIR: &str = "images";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImageType {
    Png,
    Jpeg,
    Gif,
    Webp,
    Avif,
    Bmp,
    Ico,
    Svg,
    Tiff,
}

impl ImageType {
    pub fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Gif => "image/gif",
            Self::Webp => "image/webp",
            Self::Avif => "image/avif",
            Self::Bmp => "image/bmp",
            Self::Ico => "image/x-icon",
            Self::Svg => "image/svg+xml",
            Self::Tiff => "image/tiff",
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Gif => "gif",
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Bmp => "bmp",
            Self::Ico => "ico",
            Self::Svg => "svg",
            Self::Tiff => "tiff",
        }
    }

    /// The type a file name claims, for serving images that are already in the workspace.
    pub fn from_name(name: &str) -> Option<Self> {
        let ext = extension(name)?.to_ascii_lowercase();
        Some(match ext.as_str() {
            "png" => Self::Png,
            "jpg" | "jpeg" => Self::Jpeg,
            "gif" => Self::Gif,
            "webp" => Self::Webp,
            "avif" => Self::Avif,
            "bmp" => Self::Bmp,
            "ico" => Self::Ico,
            "svg" => Self::Svg,
            "tif" | "tiff" => Self::Tiff,
            _ => return None,
        })
    }

    /// The type the bytes actually are.
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        let starts = |magic: &[u8]| bytes.starts_with(magic);
        if starts(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if starts(b"\xff\xd8\xff") {
            Some(Self::Jpeg)
        } else if starts(b"GIF87a") || starts(b"GIF89a") {
            Some(Self::Gif)
        } else if starts(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
            Some(Self::Webp)
        } else if bytes.get(4..12) == Some(b"ftypavif") {
            Some(Self::Avif)
        } else if starts(b"BM") && bytes.len() > 14 {
            Some(Self::Bmp)
        } else if starts(b"\0\0\x01\0") {
            Some(Self::Ico)
        } else if starts(b"II*\0") || starts(b"MM\0*") {
            Some(Self::Tiff)
        } else if is_svg(bytes) {
            Some(Self::Svg)
        } else {
            None
        }
    }
}

fn is_svg(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(4096)];
    let head = match std::str::from_utf8(head) {
        Ok(text) => text,
        Err(error) => match std::str::from_utf8(&head[..error.valid_up_to()]) {
            Ok(text) => text,
            Err(_) => return false,
        },
    };
    let head = head.trim_start_matches('\u{feff}').trim_start();
    head.starts_with('<') && head.to_ascii_lowercase().contains("<svg")
}

/// Checks an upload and returns the bytes to store with their type. TIFF becomes PNG when the
/// `tiff` feature is on, because browsers other than Safari cannot show TIFF.
pub(crate) fn prepare_upload(bytes: &[u8]) -> Result<(ImageType, std::borrow::Cow<'_, [u8]>)> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(Error::new(
            ErrorCode::TooLarge,
            "Image too large. Maximum size is 10 MB.",
        ));
    }
    match ImageType::sniff(bytes) {
        Some(ImageType::Tiff) => tiff_to_png(bytes).map(|png| (ImageType::Png, png.into())),
        Some(kind) => Ok((kind, bytes.into())),
        None => Err(Error::new(
            ErrorCode::Unsupported,
            "Unsupported image. Use PNG, JPEG, GIF, WebP, AVIF, SVG, BMP or ICO.",
        )),
    }
}

#[cfg(feature = "tiff")]
fn tiff_to_png(bytes: &[u8]) -> Result<Vec<u8>> {
    crate::tiff::to_png(bytes).map_err(|reason| {
        Error::new(
            ErrorCode::Unsupported,
            format!("Unreadable TIFF image: {reason}"),
        )
    })
}

#[cfg(not(feature = "tiff"))]
fn tiff_to_png(_: &[u8]) -> Result<Vec<u8>> {
    Err(Error::new(
        ErrorCode::Unsupported,
        "TIFF images are not supported.",
    ))
}

/// `<stem>-<UTC yyyymmdd-HHMMSS-ffffff>.<ext>`, with a stem that is safe in every file system.
pub(crate) fn upload_name(original: &str, kind: ImageType, now: SystemTime) -> String {
    let stem = original.rsplit_once('.').map_or(original, |(stem, _)| stem);
    let mut safe = String::new();
    for c in stem.chars().take(64) {
        if c.is_alphanumeric() || c == '_' || c == '-' {
            safe.push(c);
        } else if !safe.ends_with('-') {
            safe.push('-');
        }
    }
    let safe = safe.trim_matches('-');
    let safe = if safe.is_empty() { "image" } else { safe };
    format!("{safe}-{}.{}", utc_stamp(now), kind.extension())
}

fn utc_stamp(now: SystemTime) -> String {
    let since_epoch = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let seconds = since_epoch.as_secs();
    let (year, month, day) = civil_from_days((seconds / 86_400) as i64);
    let in_day = seconds % 86_400;
    format!(
        "{year:04}{month:02}{day:02}-{:02}{:02}{:02}-{:06}",
        in_day / 3600,
        in_day / 60 % 60,
        in_day % 60,
        since_epoch.subsec_micros()
    )
}

/// Proleptic Gregorian date of a day count since 1970-01-01 (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// The markdown `src` of `<root>/images/<file>` seen from a document in folder `doc_dir`.
pub(crate) fn src_from(doc_dir: &str, file: &str) -> String {
    let depth = if doc_dir.is_empty() {
        0
    } else {
        doc_dir.split('/').count()
    };
    format!(
        "{}{IMAGES_DIR}/{}",
        "../".repeat(depth),
        percent_encode(file)
    )
}

fn percent_encode(text: &str) -> String {
    let mut encoded = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

pub(crate) fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            decoded.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            decoded.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

/// The workspace-relative path an image `src` points to from a document in folder `doc_dir`.
/// `None` for URLs and for paths that leave the workspace.
pub(crate) fn path_from_src(doc_dir: &str, src: &str) -> Option<String> {
    let src = src.split(['?', '#']).next().unwrap_or_default();
    let first_segment = src.split('/').next().unwrap_or_default();
    if first_segment.contains(':') {
        return None;
    }
    let src = percent_decode(src)?;
    let (base, rest) = match src.strip_prefix('/') {
        Some(rest) => ("", rest),
        None => (doc_dir, src.as_str()),
    };
    let mut parts: Vec<&str> = base.split('/').filter(|part| !part.is_empty()).collect();
    for part in rest.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn sniffs_types_by_content() {
        assert_eq!(
            ImageType::sniff(b"\x89PNG\r\n\x1a\n...."),
            Some(ImageType::Png)
        );
        assert_eq!(ImageType::sniff(b"\xff\xd8\xff\xe0"), Some(ImageType::Jpeg));
        assert_eq!(ImageType::sniff(b"GIF89a.."), Some(ImageType::Gif));
        assert_eq!(
            ImageType::sniff(b"RIFF\0\0\0\0WEBPVP8 "),
            Some(ImageType::Webp)
        );
        assert_eq!(ImageType::sniff(b"II*\0...."), Some(ImageType::Tiff));
        assert_eq!(
            ImageType::sniff("\u{feff}  <?xml version=\"1.0\"?><svg xmlns=\"x\"/>".as_bytes()),
            Some(ImageType::Svg)
        );
        assert_eq!(ImageType::sniff(b"<html><script>"), None);
        assert_eq!(ImageType::sniff(b"#!/bin/sh"), None);
    }

    #[test]
    fn upload_names_are_safe_and_timestamped() {
        let at = UNIX_EPOCH + Duration::from_micros(1_797_932_740_979_200);
        assert_eq!(
            upload_name("Ünïcødé shot (1).PNG", ImageType::Png, at),
            "Ünïcødé-shot-1-20261222-094540-979200.png"
        );
        assert_eq!(
            upload_name("../../x.svg", ImageType::Png, at),
            "x-20261222-094540-979200.png"
        );
        assert_eq!(
            upload_name("", ImageType::Gif, at),
            "image-20261222-094540-979200.gif"
        );
    }

    #[test]
    fn dates_match_the_gregorian_calendar() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(11_016), (2000, 2, 29));
        assert_eq!(civil_from_days(20_809), (2026, 12, 22));
    }

    #[test]
    fn src_is_relative_to_the_document_and_encoded() {
        assert_eq!(src_from("", "a b.png"), "images/a%20b.png");
        assert_eq!(src_from("docs/sub", "ü.png"), "../../images/%C3%BC.png");
    }

    #[test]
    fn src_resolves_against_the_document_folder() {
        assert_eq!(
            path_from_src("docs", "../images/a%20b.png").as_deref(),
            Some("images/a b.png")
        );
        assert_eq!(
            path_from_src("docs", "./pic.png?v=2#x").as_deref(),
            Some("docs/pic.png")
        );
        assert_eq!(
            path_from_src("docs/sub", "/images/a.png").as_deref(),
            Some("images/a.png")
        );
        assert_eq!(path_from_src("", "../outside.png"), None);
        assert_eq!(path_from_src("", "https://example.com/a.png"), None);
        assert_eq!(path_from_src("", "data:image/png;base64,xx"), None);
        assert_eq!(path_from_src("", "C:/x.png"), None);
    }
}
