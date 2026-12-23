//! Native dialogs.

use std::path::PathBuf;

use rfd::{AsyncFileDialog, MessageButtons, MessageDialog, MessageLevel};
use tauri::WebviewWindow;

const MARKDOWN: (&str, &[&str]) = ("Markdown", &["md", "markdown"]);

/// "Open...": one dialog for a file or a folder on macOS. Windows cannot pick both in one
/// dialog, so it asks which first.
pub async fn pick_path(window: &WebviewWindow) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        AsyncFileDialog::new()
            .set_title("Open file or folder")
            .add_filter(MARKDOWN.0, MARKDOWN.1)
            .set_parent(window)
            .pick_file_or_folder()
            .await
            .map(|handle| handle.path().to_path_buf())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let choice = rfd::AsyncMessageDialog::new()
            .set_title("Open")
            .set_description("What would you like to open?")
            .set_buttons(MessageButtons::YesNoCancelCustom(
                "Markdown File".into(),
                "Folder".into(),
                "Cancel".into(),
            ))
            .set_parent(window)
            .show()
            .await;
        let picked = match choice {
            rfd::MessageDialogResult::Yes => pick_file(window).await,
            rfd::MessageDialogResult::No => pick_folder(window).await,
            rfd::MessageDialogResult::Custom(label) if label == "Markdown File" => {
                pick_file(window).await
            }
            rfd::MessageDialogResult::Custom(label) if label == "Folder" => {
                pick_folder(window).await
            }
            _ => None,
        };
        picked.map(|handle| handle.path().to_path_buf())
    }
}

#[cfg(not(target_os = "macos"))]
async fn pick_file(window: &WebviewWindow) -> Option<rfd::FileHandle> {
    AsyncFileDialog::new()
        .set_title("Open markdown file")
        .add_filter(MARKDOWN.0, MARKDOWN.1)
        .set_parent(window)
        .pick_file()
        .await
}

#[cfg(not(target_os = "macos"))]
async fn pick_folder(window: &WebviewWindow) -> Option<rfd::FileHandle> {
    AsyncFileDialog::new()
        .set_title("Open workspace folder")
        .set_parent(window)
        .pick_folder()
        .await
}

/// Where to save an exported PDF.
pub async fn pick_pdf_path(window: &WebviewWindow, suggested_name: &str) -> Option<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(path) = std::env::var_os("MARKDOWN_OS_E2E_PDF_PATH") {
        return Some(PathBuf::from(path));
    }
    AsyncFileDialog::new()
        .set_title("Export to PDF")
        .set_file_name(suggested_name)
        .add_filter("PDF", &["pdf"])
        .set_parent(window)
        .save_file()
        .await
        .map(|handle| handle.path().to_path_buf())
}

/// The app could not start; there is no window to show the error in.
pub fn launch_failed(message: &str) {
    let message = if message.is_empty() {
        "Failed to launch desktop app."
    } else {
        message
    };
    MessageDialog::new()
        .set_level(MessageLevel::Error)
        .set_title("Markdown-OS Desktop")
        .set_description(message)
        .set_buttons(MessageButtons::Ok)
        .show();
}
