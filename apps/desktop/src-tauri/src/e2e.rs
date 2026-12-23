//! Test hooks, compiled only with the `e2e` feature. The suite in `e2e/desktop` writes one JSON
//! request per line and reads `E2E <id> <result>` lines back:
//! - `{"id":1,"eval":"<expression>"}` evaluates in the page; the result is its JSON value.
//! - `{"id":2,"quit":true}` quits the way Cmd+Q (macOS) or the close button (Windows) does.
//! - `{"id":3,"hide":true}` hides the window, as closing it does on macOS.
//! - `{"id":4,"undoMenu":true}` answers whether Edit › Undo and Redo are enabled (macOS).
//!
//! The lines go over stdin and stdout, unless `e2e-port` in the app's cache folder names a port
//! on 127.0.0.1: an app started by `open` or by an installer has no stdio of the suite's, so it
//! connects there instead and says `E2E hello {"pid":…,"version":…,"exe":…}` first.

use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;

use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::events::lock;
use crate::update;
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

#[derive(Clone)]
struct Replies(Arc<Mutex<Box<dyn Write + Send>>>);

impl Replies {
    fn send(&self, line: &str) {
        let mut out = lock(&self.0);
        let _ = writeln!(out, "{line}");
        let _ = out.flush();
    }
}

pub fn listen(app: AppHandle) {
    thread::spawn(move || match connect(&app) {
        Some(stream) => {
            let Ok(reader) = stream.try_clone() else {
                return;
            };
            let replies = Replies(Arc::new(Mutex::new(Box::new(stream))));
            let hello = json!({
                "pid": std::process::id(),
                "version": app.package_info().version.to_string(),
                "exe": std::env::current_exe().unwrap_or_default(),
            });
            replies.send(&format!("E2E hello {hello}"));
            serve(&app, BufReader::new(reader), &replies);
        }
        None => {
            let replies = Replies(Arc::new(Mutex::new(Box::new(std::io::stdout()))));
            serve(&app, std::io::stdin().lock(), &replies);
        }
    });
}

fn connect(app: &AppHandle) -> Option<TcpStream> {
    let dir = update::cache_dir(&app.config().identifier)?;
    let port: u16 = std::fs::read_to_string(dir.join("e2e-port"))
        .ok()?
        .trim()
        .parse()
        .ok()?;
    TcpStream::connect((Ipv4Addr::LOCALHOST, port)).ok()
}

fn serve(app: &AppHandle, input: impl BufRead, replies: &Replies) {
    for line in input.lines() {
        let Ok(line) = line else { return };
        let Ok(request) = serde_json::from_str::<Request>(&line) else {
            continue;
        };
        let Some(window) = app.get_webview_window(MAIN) else {
            continue;
        };
        let id = request.id;
        let reply = |result: &str| replies.send(&format!("E2E {id} {result}"));
        if request.quit {
            quit(app);
            reply("true");
        } else if request.undo_menu {
            reply(&undo_menu(app));
        } else if request.hide {
            reply(&window.hide().is_ok().to_string());
        } else if let Some(js) = request.eval {
            let later = replies.clone();
            let sent = window.eval_with_callback(js, move |result| {
                later.send(&format!("E2E {id} {result}"));
            });
            if sent.is_err() {
                reply("null");
            }
        }
    }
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

#[cfg(target_os = "macos")]
fn quit(app: &AppHandle) {
    crate::lifecycle::macos::terminate(app);
}

#[cfg(not(target_os = "macos"))]
fn quit(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.close();
    }
}
