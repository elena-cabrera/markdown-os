//! Raw IPC bodies. Documents and images travel as bytes, never as JSON strings: the small fields
//! come first, each ended by a NUL byte (which paths and revisions cannot contain), then the
//! content. `packages/app/src/platform/desktop/ipc.ts` writes and reads the same layout.

use markdown_os_core::{Error, ErrorCode, Result};
use tauri::ipc::{InvokeBody, Request};

/// `N` NUL-terminated text fields, then the rest of the body.
pub fn split<const N: usize>(request: &Request<'_>) -> Result<([String; N], Vec<u8>)> {
    let InvokeBody::Raw(body) = request.body() else {
        return Err(malformed());
    };
    let (fields, rest) = split_bytes::<N>(body).ok_or_else(malformed)?;
    Ok((fields, rest.to_vec()))
}

fn split_bytes<const N: usize>(mut body: &[u8]) -> Option<([String; N], &[u8])> {
    let mut fields: [String; N] = std::array::from_fn(|_| String::new());
    for field in &mut fields {
        let end = body.iter().position(|&byte| byte == 0)?;
        *field = String::from_utf8(body[..end].to_vec()).ok()?;
        body = &body[end + 1..];
    }
    Some((fields, body))
}

/// A document for `readDoc`: its revision, a newline, then its exact bytes.
pub fn frame_doc(revision: &str, text: String) -> Vec<u8> {
    let mut body = Vec::with_capacity(revision.len() + 1 + text.len());
    body.extend_from_slice(revision.as_bytes());
    body.push(b'\n');
    body.extend_from_slice(text.as_bytes());
    body
}

pub fn into_text(bytes: Vec<u8>) -> Result<String> {
    String::from_utf8(bytes).map_err(|_| Error::new(ErrorCode::NotUtf8, "The text is not UTF-8."))
}

fn malformed() -> Error {
    Error::new(ErrorCode::Io, "The app sent a malformed request.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fields_end_at_nul_and_the_rest_is_untouched() {
        let body = b"notes/a.md\0rev-1\0\xef\xbb\xbftext\0with nul\r\n";
        let ([path, base], rest) = split_bytes::<2>(body).unwrap();
        assert_eq!(path, "notes/a.md");
        assert_eq!(base, "rev-1");
        assert_eq!(rest, b"\xef\xbb\xbftext\0with nul\r\n");
    }

    #[test]
    fn empty_fields_and_content_are_allowed() {
        let ([path, base], rest) = split_bytes::<2>(b"a.md\0\0").unwrap();
        assert_eq!((path.as_str(), base.as_str(), rest), ("a.md", "", &b""[..]));
    }

    #[test]
    fn a_missing_field_is_malformed() {
        assert!(split_bytes::<2>(b"a.md\0no second terminator").is_none());
        assert!(split_bytes::<1>(b"\xff\0").is_none());
    }

    #[test]
    fn a_framed_doc_keeps_its_bytes() {
        let body = frame_doc("abc", "\u{feff}x\r\n".into());
        assert_eq!(body, b"abc\n\xef\xbb\xbfx\r\n");
    }
}
