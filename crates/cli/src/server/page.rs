//! The editor page, with the boot payload inlined so the first paint needs no extra request.

use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{Html, IntoResponse, Response};
use markdown_os_core::Boot;

use super::assets::INDEX_HTML;

const MISSING_BUNDLE: &str = "<!doctype html><meta charset=utf-8><title>Markdown-OS</title>\
<p>This build of <code>markdown-os</code> does not contain the editor.</p>\
<p>Run <code>pnpm build:cli</code> in the repository, then build the binary again.</p>";

pub fn render(boot: &Boot, nonce: &str) -> Response {
    let Some(template) = INDEX_HTML else {
        return (StatusCode::SERVICE_UNAVAILABLE, Html(MISSING_BUNDLE)).into_response();
    };
    let html = inject(template, boot, nonce);
    let csp = format!(
        "default-src 'self'; script-src 'self' 'nonce-{nonce}'; style-src 'self' 'unsafe-inline'; \
         img-src 'self' data: blob: http: https:; font-src 'self' data:; connect-src 'self'; \
         object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    let mut response = Html(html).into_response();
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(csp) = HeaderValue::from_str(&csp) {
        headers.insert(header::CONTENT_SECURITY_POLICY, csp);
    }
    response
}

/// Gives every script of the page the nonce and puts the boot payload before the first one.
fn inject(template: &str, boot: &Boot, nonce: &str) -> String {
    let html = template.replace("<script", &format!("<script nonce=\"{nonce}\""));
    let boot_script = format!(
        "<script nonce=\"{nonce}\">window.__MDOS_BOOT__={}</script>",
        script_json(boot)
    );
    let at = html
        .find("<script")
        .or_else(|| html.find("</head>"))
        .unwrap_or(0);
    let mut page = String::with_capacity(html.len() + boot_script.len());
    page.push_str(&html[..at]);
    page.push_str(&boot_script);
    page.push_str(&html[at..]);
    page
}

/// JSON that cannot close the script element or break out of it in any parser.
fn script_json(boot: &Boot) -> String {
    let json = serde_json::to_string(boot).unwrap_or_else(|_| "null".into());
    let mut safe = String::with_capacity(json.len());
    for c in json.chars() {
        match c {
            '<' => safe.push_str("\\u003c"),
            '>' => safe.push_str("\\u003e"),
            '&' => safe.push_str("\\u0026"),
            '\u{2028}' => safe.push_str("\\u2028"),
            '\u{2029}' => safe.push_str("\\u2029"),
            _ => safe.push(c),
        }
    }
    safe
}

#[cfg(test)]
mod tests {
    use markdown_os_core::{Doc, Os, WorkspaceInfo};

    use super::*;

    fn boot(text: &str) -> Boot {
        Boot {
            workspace: WorkspaceInfo::browser(),
            files: None,
            doc: Some(Doc {
                path: "a.md".into(),
                text: text.into(),
                revision: "0".into(),
            }),
            app_version: "2.0.0".into(),
            os: Os::Linux,
        }
    }

    #[test]
    fn the_payload_cannot_end_the_script() {
        let hostile = "</script><script>alert(1)</script><!-- \u{2028} & >";
        let page = inject(
            "<html><head><script type=module src=/a.js></script></head></html>",
            &boot(hostile),
            "n0",
        );
        let payload_start = page.find("window.__MDOS_BOOT__=").unwrap();
        let payload_end = payload_start + page[payload_start..].find("</script>").unwrap();
        let payload = &page[payload_start + "window.__MDOS_BOOT__=".len()..payload_end];
        let parsed: serde_json::Value = serde_json::from_str(payload).unwrap();
        assert_eq!(parsed["doc"]["text"], hostile);
        assert!(!payload.contains('<'));
        assert!(page.contains("<script nonce=\"n0\" type=module src=/a.js>"));
        assert!(page.find("__MDOS_BOOT__").unwrap() < page.find("/a.js").unwrap());
    }
}
