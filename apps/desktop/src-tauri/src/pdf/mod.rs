//! "Export to PDF": the system webview prints the page to a vector PDF. The page has already put a
//! light, static copy of the document in `#print-root`, the only thing `@media print` shows, so
//! the output has selectable text and working links on A4 pages.

use std::path::PathBuf;
use std::sync::mpsc;

use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod webview2;

/// A4 portrait, and the margins of `print.css` (`@page { margin: 10mm 12mm }`), in millimetres.
#[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
mod page {
    pub const WIDTH_MM: f64 = 210.0;
    pub const HEIGHT_MM: f64 = 297.0;
    pub const MARGIN_Y_MM: f64 = 10.0;
    pub const MARGIN_X_MM: f64 = 12.0;
}

type Done = mpsc::Sender<Result<(), String>>;

pub async fn export(window: &WebviewWindow, path: PathBuf) -> Result<(), String> {
    let (done, finished) = mpsc::channel();
    start(window, path, done)?;
    tauri::async_runtime::spawn_blocking(move || finished.recv())
        .await
        .map_err(|error| error.to_string())?
        .map_err(|_| "The PDF export stopped.".to_owned())?
}

#[cfg(target_os = "macos")]
use macos::start;
#[cfg(windows)]
use webview2::start;

#[cfg(not(any(target_os = "macos", windows)))]
fn start(_window: &WebviewWindow, _path: PathBuf, _done: Done) -> Result<(), String> {
    Err("PDF export is not available on this system.".into())
}
