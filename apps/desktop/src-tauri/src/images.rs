//! Images of the workspace, served to the page on their own scheme:
//! `mdimg://localhost/?doc=<document>&src=<src>` on macOS, `http://mdimg.localhost/?…` on Windows.
//! `markdown-os-core` resolves `src` against the document and refuses anything outside the
//! workspace.

use std::fs;

use markdown_os_core::Workspace;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{Manager, UriSchemeContext, UriSchemeResponder, Wry};

use crate::shell::Shell;

pub const SCHEME: &str = "mdimg";

pub fn serve(
    context: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let workspace = context.app_handle().state::<Shell>().workspace().ok();
    let query = request.uri().query().unwrap_or_default().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let response = match (workspace, image_params(&query)) {
            (Some(workspace), Some((doc, src))) => respond(&workspace, &doc, &src),
            _ => status(StatusCode::NOT_FOUND),
        };
        responder.respond(response);
    });
}

fn respond(workspace: &Workspace, doc: &str, src: &str) -> Response<Vec<u8>> {
    let Ok(image) = workspace.resolve_image(doc, src) else {
        return status(StatusCode::NOT_FOUND);
    };
    match fs::read(&image.path) {
        Ok(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, image.kind.mime())
            // The file can change on disk; the webview asks again on the next render.
            .header(header::CACHE_CONTROL, "no-cache")
            .body(bytes)
            .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR)),
        Err(_) => status(StatusCode::NOT_FOUND),
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = code;
    response
}

/// `doc` and `src` from the query string, decoded.
fn image_params(query: &str) -> Option<(String, String)> {
    let mut doc = None;
    let mut src = None;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "doc" => doc = Some(value.into_owned()),
            "src" => src = Some(value.into_owned()),
            _ => {}
        }
    }
    Some((doc?, src?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parameters_are_decoded() {
        assert_eq!(
            image_params("doc=notes%2Fa%20b.md&src=..%2Fimg%2Fcaf%C3%A9.png"),
            Some(("notes/a b.md".into(), "../img/café.png".into()))
        );
        assert_eq!(image_params("src=a.png"), None);
    }

    #[test]
    fn images_outside_the_workspace_are_not_served() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("ws");
        fs::create_dir_all(root.join("img")).unwrap();
        fs::write(root.join("doc.md"), "").unwrap();
        fs::write(root.join("img/a.png"), b"\x89PNG\r\n\x1a\nrest").unwrap();
        fs::write(dir.path().join("secret.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        let workspace = Workspace::open(&root).unwrap();

        let inside = respond(&workspace, "doc.md", "img/a.png");
        assert_eq!(inside.status(), StatusCode::OK);
        assert_eq!(inside.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(inside.body(), b"\x89PNG\r\n\x1a\nrest");

        assert_eq!(
            respond(&workspace, "doc.md", "../secret.png").status(),
            StatusCode::NOT_FOUND
        );
        let absolute = dir.path().join("secret.png");
        assert_eq!(
            respond(&workspace, "doc.md", absolute.to_str().unwrap()).status(),
            StatusCode::NOT_FOUND
        );
    }
}
