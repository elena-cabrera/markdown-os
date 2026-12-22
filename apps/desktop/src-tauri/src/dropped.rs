//! A markdown file dropped on the window while there is no folder to import it into is opened
//! instead. The page sees the drop as HTML5 (`File` objects, no paths); the path comes from the
//! system: the drag pasteboard on macOS, the WebView2 `File` object on Windows. Either way it
//! reaches the page as an `open-path` event, like a file opened from Finder or Explorer.

use tauri::{AppHandle, Manager};

use crate::events::ShellEvent;
use crate::shell::Shell;

fn open_path(app: &AppHandle, path: String) {
    app.state::<Shell>()
        .events()
        .send(&ShellEvent::OpenPath { path });
}

/// The drag pasteboard keeps the dropped files until the next drag starts.
#[cfg(target_os = "macos")]
pub fn open(app: &AppHandle, name: &str) {
    use objc2_app_kit::{NSPasteboard, NSPasteboardNameDrag, NSPasteboardTypeFileURL};

    // SAFETY: plain AppKit calls; the pasteboard and its items are retained for the duration.
    let urls: Vec<String> = unsafe {
        let pasteboard = NSPasteboard::pasteboardWithName(NSPasteboardNameDrag);
        let items = pasteboard.pasteboardItems().unwrap_or_default();
        items
            .iter()
            .filter_map(|item| item.stringForType(NSPasteboardTypeFileURL))
            .map(|url| url.to_string())
            .collect()
    };
    let path = urls
        .iter()
        .filter_map(|url| url::Url::parse(url).ok()?.to_file_path().ok())
        .find(|path| path.file_name().is_some_and(|file| file == name));
    if let Some(path) = path {
        open_path(app, path.to_string_lossy().into_owned());
    }
}

/// The page posts the dropped `File` with `chrome.webview.postMessageWithAdditionalObjects`.
#[cfg(windows)]
pub fn listen(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs,
        ICoreWebView2WebMessageReceivedEventArgs2,
    };
    use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
    use windows::core::{Interface, PWSTR};

    const MESSAGE: &str = "markdown-os:open-dropped";

    fn dropped_path(args: &ICoreWebView2WebMessageReceivedEventArgs) -> Option<String> {
        // SAFETY: WebView2 calls on the UI thread with live arguments; strings are freed by take_pwstr.
        unsafe {
            let mut message = PWSTR::null();
            args.TryGetWebMessageAsString(&mut message).ok()?;
            if take_pwstr(message) != MESSAGE {
                return None;
            }
            let objects = args
                .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()
                .ok()?
                .AdditionalObjects()
                .ok()?;
            let file = objects
                .GetValueAtIndex(0)
                .ok()?
                .cast::<ICoreWebView2File>()
                .ok()?;
            let mut path = PWSTR::null();
            file.Path(&mut path).ok()?;
            Some(take_pwstr(path))
        }
    }

    let app = window.app_handle().clone();
    let _ = window.with_webview(move |webview| {
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            if let Some(path) = args.as_ref().and_then(dropped_path) {
                open_path(&app, path);
            }
            Ok(())
        }));
        let mut token = 0;
        // SAFETY: called on the UI thread that owns the controller.
        unsafe {
            if let Ok(core) = webview.controller().CoreWebView2() {
                let _ = core.add_WebMessageReceived(&handler, &mut token);
            }
        }
    });
}
