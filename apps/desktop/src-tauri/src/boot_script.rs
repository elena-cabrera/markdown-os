//! The boot payload as an initialization script, so the page's first frame already shows the
//! launch document without asking for it.

use markdown_os_core::Boot;
use serde::Serialize;

use crate::update::Tabs;

/// Above this, the document is left out and the page reads it as raw bytes instead: the script
/// is parsed as JavaScript on every load of the page.
pub const INLINE_DOC_LIMIT: usize = 2 * 1024 * 1024;

/// The script runs before the page's own scripts on every load. Only the first load of the
/// window gets the payload; a reloaded page asks for the current workspace with `boot`, because
/// the workspace may have changed since the window was created.
pub fn script(mut boot: Boot, tabs: Option<&Tabs>) -> String {
    if boot
        .doc
        .as_ref()
        .is_some_and(|doc| doc.text.len() > INLINE_DOC_LIMIT)
    {
        boot.doc = None;
    }
    #[derive(Serialize)]
    struct Payload<'a> {
        #[serde(flatten)]
        boot: &'a Boot,
        #[serde(flatten)]
        tabs: Option<&'a Tabs>,
    }
    let json =
        serde_json::to_string(&Payload { boot: &boot, tabs }).unwrap_or_else(|_| "null".into());
    format!(
        "(()=>{{const k=\"markdown-os-booted\";try{{if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,\"1\")}}catch{{}}window.__MDOS_BOOT__={}}})()",
        js_safe(&json)
    )
}

/// JSON is JavaScript, except that U+2028 and U+2029 end a line inside string literals in older
/// engines.
fn js_safe(json: &str) -> String {
    json.replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

#[cfg(test)]
mod tests {
    use markdown_os_core::{Doc, Os, WorkspaceInfo, WorkspaceKind};

    use super::*;

    fn boot(text: &str) -> Boot {
        Boot {
            workspace: WorkspaceInfo {
                kind: WorkspaceKind::File,
                location: Some("/notes/a.md".into()),
                file: Some("a.md".into()),
            },
            files: None,
            doc: Some(Doc {
                path: "a.md".into(),
                text: text.into(),
                revision: "r1".into(),
            }),
            app_version: "2.0.0".into(),
            os: Os::Macos,
        }
    }

    fn payload(script: &str) -> serde_json::Value {
        let start = script.find("__MDOS_BOOT__=").unwrap() + "__MDOS_BOOT__=".len();
        let end = script.rfind("})()").unwrap();
        serde_json::from_str(&script[start..end]).unwrap()
    }

    #[test]
    fn the_document_arrives_byte_for_byte() {
        let text = "\u{feff}# Title\r\n\r\n</script> \u{2028} \"quoted\" \\ end\n";
        let script = script(boot(text), None);
        assert!(!script.contains('\u{2028}'));
        let value = payload(&script);
        assert_eq!(value["doc"]["text"], text);
        assert_eq!(value["doc"]["revision"], "r1");
        assert_eq!(value["workspace"]["kind"], "file");
        assert_eq!(value["appVersion"], "2.0.0");
        assert!(value.get("tabs").is_none());
    }

    #[test]
    fn tabs_reopened_after_an_update_come_with_the_boot() {
        let tabs = Tabs {
            tabs: vec!["a.md".into(), "sub/b.md".into()],
            active: Some("sub/b.md".into()),
        };
        let value = payload(&script(boot("x"), Some(&tabs)));
        assert_eq!(value["tabs"], serde_json::json!(["a.md", "sub/b.md"]));
        assert_eq!(value["active"], "sub/b.md");
        assert_eq!(value["workspace"]["kind"], "file");
    }

    #[test]
    fn a_large_document_is_left_for_the_page_to_read() {
        let script = script(boot(&"x".repeat(INLINE_DOC_LIMIT + 1)), None);
        let value = payload(&script);
        assert!(value["doc"].is_null());
        assert_eq!(value["workspace"]["file"], "a.md");
    }
}
