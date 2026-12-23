//! Tauri's build step, with two additions:
//! - only the commands listed here exist for the page (see capabilities/main.json);
//! - the Content-Security-Policy allows exactly the inline scripts of the built page, whose hashes
//!   `pnpm build:desktop` writes to `csp-hashes.json`.

use std::env;
use std::fs;
use std::path::Path;

use serde_json::{Value, json};

const COMMANDS: &[&str] = &[
    "boot",
    "subscribe",
    "list_files",
    "read_doc",
    "write_doc",
    "create_doc",
    "rename",
    "delete_doc",
    "save_image",
    "pick_path",
    "open_path",
    "open_dropped",
    "close_workspace",
    "ready",
    "defer_close",
    "finish_close",
    "export_pdf",
    "context_menu",
    "undo_state",
    "window_theme",
    "can_update",
    "download_update",
    "install_update",
];

const DIST: &str = "../../../packages/app/dist/desktop";

fn main() {
    let hashes = Path::new(DIST).join("csp-hashes.json");
    println!("cargo::rerun-if-changed={}", hashes.display());
    println!("cargo::rerun-if-env-changed=TAURI_CONFIG");
    // Debug builds also talk to Vite's hot-reload socket (`pnpm dev:desktop`).
    let debug = env::var("PROFILE").as_deref() == Ok("debug");
    let config = with_csp(
        env::var("TAURI_CONFIG").ok(),
        &script_hashes(&hashes),
        debug,
    );
    // tauri-build reads TAURI_CONFIG now, `generate_context!` while compiling the crate.
    // SAFETY: the build script is single-threaded.
    unsafe { env::set_var("TAURI_CONFIG", &config) };
    println!("cargo::rustc-env=TAURI_CONFIG={config}");

    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    tauri_build::try_build(attributes).expect("tauri build step");
}

/// `script-src` sources for the page's inline scripts. Without a built page (`tauri dev`), none.
fn script_hashes(path: &Path) -> Vec<String> {
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let parsed: Value = serde_json::from_str(&text).expect("csp-hashes.json is JSON");
    parsed["script-src"]
        .as_array()
        .expect("csp-hashes.json has a script-src list")
        .iter()
        .map(|hash| hash.as_str().expect("hashes are strings").to_owned())
        .collect()
}

/// The configuration override with the CSP added to whatever `--config` passed in.
fn with_csp(overrides: Option<String>, hashes: &[String], debug: bool) -> String {
    let mut config: Value = overrides
        .map(|text| serde_json::from_str(&text).expect("TAURI_CONFIG is JSON"))
        .unwrap_or_else(|| json!({}));
    let script_src = std::iter::once("'self'".to_owned())
        .chain(hashes.iter().cloned())
        .collect::<Vec<_>>()
        .join(" ");
    let mut connect_src = "ipc: http://ipc.localhost https://api.github.com".to_owned();
    if debug {
        connect_src.push_str(" ws://localhost:5173");
    }
    config["app"]["security"]["csp"] = json!({
        "default-src": "'self'",
        "script-src": script_src,
        // Inline style attributes come from the editor and from mermaid's SVG.
        "style-src": "'self' 'unsafe-inline'",
        "img-src": "'self' data: blob: http: https: mdimg: http://mdimg.localhost",
        "font-src": "'self' data:",
        "connect-src": connect_src,
        "object-src": "'none'",
        "base-uri": "'none'",
        "form-action": "'none'",
        "frame-ancestors": "'none'",
    });
    config.to_string()
}
