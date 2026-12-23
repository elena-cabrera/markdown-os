//! The commands behind `packages/app/src/platform/desktop.ts`. Anything that touches the disk runs
//! on a blocking thread, never on the main thread. Errors serialise to `{ code, message }`.

use markdown_os_core::{Boot, Error, ErrorCode, Result};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use tauri::ipc::{Channel, Request, Response};
use tauri::{AppHandle, Manager, State, WebviewWindow, Wry};

use crate::context_menu::{self, ContextMenuRequest};
#[cfg(target_os = "macos")]
use crate::dropped;
use crate::ipc_body;
use crate::menu::{self, UndoState};
use crate::shell::Shell;
use crate::update::{self, InstallRequest};
use crate::{dialogs, lifecycle, pdf, window};

/// Also listed in build.rs: commands not listed there cannot be called by the page.
pub fn handler() -> impl Fn(tauri::ipc::Invoke<Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        boot,
        subscribe,
        list_files,
        read_doc,
        write_doc,
        create_doc,
        rename,
        delete_doc,
        save_image,
        pick_path,
        open_path,
        #[cfg(target_os = "macos")]
        open_dropped,
        close_workspace,
        ready,
        defer_close,
        finish_close,
        export_pdf,
        context_menu,
        undo_state,
        window_theme,
        can_update,
        download_update,
        install_update,
    ]
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| Error::new(ErrorCode::Io, "The operation was interrupted."))?
}

/// The current workspace, for a page that was reloaded after the window was created.
#[tauri::command]
async fn boot(app: AppHandle) -> Result<Boot> {
    blocking(move || Ok(app.state::<Shell>().boot())).await
}

#[tauri::command]
fn subscribe(app: AppHandle, shell: State<'_, Shell>, channel: Channel<Value>) {
    shell.events().subscribe(channel);
    shell.closing.page_replaced(&app);
}

#[tauri::command]
async fn list_files(shell: State<'_, Shell>) -> Result<Vec<String>> {
    let workspace = shell.workspace()?;
    blocking(move || Ok(workspace.list())).await
}

#[tauri::command]
async fn read_doc(shell: State<'_, Shell>, path: String) -> Result<Response> {
    let workspace = shell.workspace()?;
    let doc = blocking(move || workspace.read(&path)).await?;
    Ok(Response::new(ipc_body::frame_doc(&doc.revision, doc.text)))
}

/// Body: path, base revision (empty for none), text. Returns the new revision.
#[tauri::command]
async fn write_doc(shell: State<'_, Shell>, request: Request<'_>) -> Result<String> {
    let workspace = shell.workspace()?;
    let ([path, base], text) = ipc_body::split::<2>(&request)?;
    let text = ipc_body::into_text(text)?;
    blocking(move || {
        let base = (!base.is_empty()).then_some(base.as_str());
        workspace.write(&path, &text, base)
    })
    .await
}

#[derive(Serialize)]
struct Created {
    path: String,
    revision: String,
}

/// Body: path, text.
#[tauri::command]
async fn create_doc(shell: State<'_, Shell>, request: Request<'_>) -> Result<Created> {
    let workspace = shell.workspace()?;
    let ([path], text) = ipc_body::split::<1>(&request)?;
    let text = ipc_body::into_text(text)?;
    let doc = blocking(move || workspace.create(&path, &text)).await?;
    Ok(Created {
        path: doc.path,
        revision: doc.revision,
    })
}

#[tauri::command]
async fn rename(shell: State<'_, Shell>, from: String, to: String) -> Result<()> {
    let workspace = shell.workspace()?;
    blocking(move || workspace.rename(&from, &to)).await
}

#[tauri::command]
async fn delete_doc(shell: State<'_, Shell>, path: String) -> Result<()> {
    let workspace = shell.workspace()?;
    blocking(move || workspace.delete(&path)).await
}

/// Body: document path, file name, image bytes. Returns the `src` for the markdown.
#[tauri::command]
async fn save_image(shell: State<'_, Shell>, request: Request<'_>) -> Result<String> {
    let workspace = shell.workspace()?;
    let ([doc, name], bytes) = ipc_body::split::<2>(&request)?;
    blocking(move || workspace.save_image(&doc, &name, &bytes)).await
}

#[tauri::command]
async fn pick_path(window: WebviewWindow) -> Result<Option<String>> {
    Ok(dialogs::pick_path(&window)
        .await
        .map(|path| path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn open_path(app: AppHandle, path: String) -> Result<Boot> {
    blocking(move || app.state::<Shell>().open(&PathBuf::from(path))).await
}

/// A markdown file was dropped on the window; its path arrives as an `open-path` event.
/// On Windows the page posts the file to WebView2 instead (see `dropped::listen`).
#[cfg(target_os = "macos")]
#[tauri::command]
fn open_dropped(app: AppHandle, name: String) {
    dropped::open(&app, &name);
}

#[tauri::command]
async fn close_workspace(app: AppHandle) -> Result<Boot> {
    blocking(move || Ok(app.state::<Shell>().close())).await
}

/// The page painted its first frame.
#[tauri::command]
fn ready(window: WebviewWindow) {
    window::page_ready(&window);
}

/// The page received `close-requested` and answers with `finish_close`.
#[tauri::command]
fn defer_close(shell: State<'_, Shell>) {
    shell.closing.acknowledge();
}

/// After `close-requested`: quit, or stay because the user kept unsaved changes.
#[tauri::command]
fn finish_close(app: AppHandle, quit: bool) {
    lifecycle::finish(&app, quit);
}

/// Asks where to save, then prints the page (its `@media print` copy) to a PDF there.
/// Resolves to false when the user cancels.
#[tauri::command]
async fn export_pdf(window: WebviewWindow, suggested_name: String) -> Result<bool> {
    let Some(path) = dialogs::pick_pdf_path(&window, &suggested_name).await else {
        return Ok(false);
    };
    pdf::export(&window, path)
        .await
        .map_err(|message| Error::new(ErrorCode::Io, message))?;
    Ok(true)
}

#[tauri::command]
fn context_menu(window: WebviewWindow, request: ContextMenuRequest) -> Result<()> {
    context_menu::popup(&window, &request)
        .map_err(|error| Error::new(ErrorCode::Io, error.to_string()))
}

/// The theme the user chose is dark (true) or light (false); null follows the system.
#[tauri::command]
fn window_theme(window: WebviewWindow, dark: Option<bool>) {
    window::set_theme(&window, dark);
}

/// Whether Undo and Redo can act now, for the Edit menu.
#[tauri::command]
fn undo_state(app: AppHandle, state: UndoState) {
    menu::set_undo_state(&app, state);
}

/// Whether this copy can replace itself with a new version.
#[tauri::command]
fn can_update() -> bool {
    update::can_install()
}

/// Downloads and verifies the newest version. `progress` gets the percentage done, or null.
#[tauri::command]
async fn download_update(app: AppHandle, progress: Channel<Option<u8>>) -> Result<()> {
    update::download(&app, progress)
        .await
        .map_err(|message| update_failed("download", message))
}

/// Installs the downloaded version and restarts into it. Returns only when nothing was
/// installed, or while the app quits.
#[tauri::command]
async fn install_update(app: AppHandle, reopen: InstallRequest) -> Result<()> {
    update::install(app, reopen)
        .await
        .map_err(|message| update_failed("install", message))
}

fn update_failed(step: &str, message: String) -> Error {
    eprintln!("markdown-os: update {step} failed: {message}");
    Error::new(ErrorCode::Io, message)
}
