//! Test hooks, compiled only with the `e2e` feature. The suite in `e2e/desktop` writes one JSON
//! request per line to stdin and reads `E2E <id> <result>` lines from stdout:
//! - `{"id":1,"eval":"<expression>"}` evaluates in the page; the result is its JSON value.
//! - `{"id":2,"quit":true}` quits the way Cmd+Q (macOS) or the close button (Windows) does.
//! - `{"id":3,"hide":true}` hides the window, as closing it does on macOS.
//! - `{"id":4,"undoMenu":true}` answers whether Edit › Undo and Redo are enabled (macOS).

use std::io::{BufRead, Write};
use std::thread;

use serde::Deserialize;
use tauri::{AppHandle, Manager};

use crate::window::MAIN;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    id: u64,
    eval: Option<String>,
    #[serde(default)]
    quit: bool,
    #[serde(default)]
    hide: bool,
    #[serde(default)]
    undo_menu: bool,
}

pub fn listen(app: AppHandle) {
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { return };
            let Ok(request) = serde_json::from_str::<Request>(&line) else {
                continue;
            };
            let Some(window) = app.get_webview_window(MAIN) else {
                continue;
            };
            let id = request.id;
            if request.quit {
                quit(&app);
                reply(id, "true");
            } else if request.undo_menu {
                reply(id, &undo_menu(&app));
            } else if request.hide {
                reply(id, &window.hide().is_ok().to_string());
            } else if let Some(js) = request.eval {
                let sent = window.eval_with_callback(js, move |result| reply(id, &result));
                if sent.is_err() {
                    reply(id, "null");
                }
            }
        }
    });
}

/// `[undo, redo]`, each enabled or not; null without a menu bar.
fn undo_menu(app: &AppHandle) -> String {
    #[cfg(target_os = "macos")]
    if let Some(edit) = app.try_state::<crate::menu::EditItems>() {
        let enabled = |item: &tauri::menu::MenuItem<tauri::Wry>| item.is_enabled().unwrap_or(false);
        return format!("[{},{}]", enabled(&edit.undo), enabled(&edit.redo));
    }
    let _ = app;
    "null".to_owned()
}

fn reply(id: u64, result: &str) {
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(stdout, "E2E {id} {result}");
    let _ = stdout.flush();
}

/// Sends `terminate:` the way the Quit menu item does: from the run loop, outside tao's event
/// handler and the main dispatch queue, both of which AppKit's quit sequence needs free.
#[cfg(target_os = "macos")]
fn quit(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| {
        let Some(mtm) = objc2::MainThreadMarker::new() else {
            return;
        };
        let ns_app = objc2_app_kit::NSApplication::sharedApplication(mtm);
        let nothing: *const objc2::runtime::AnyObject = std::ptr::null();
        // SAFETY: `terminate:` takes one object argument; nil is allowed.
        let _: () = unsafe {
            objc2::msg_send![&*ns_app, performSelectorOnMainThread: objc2::sel!(terminate:), withObject: nothing, waitUntilDone: false]
        };
    });
}

#[cfg(not(target_os = "macos"))]
fn quit(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.close();
    }
}
