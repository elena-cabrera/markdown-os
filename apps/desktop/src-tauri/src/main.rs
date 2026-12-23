//! Markdown-OS desktop: one window around the app in `packages/app`, with the workspace on disk
//! handled in-process by `markdown-os-core`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod boot_script;
mod commands;
mod context_menu;
mod dialogs;
mod dropped;
#[cfg(feature = "e2e")]
mod e2e;
mod events;
mod images;
mod ipc_body;
mod launch;
#[cfg(target_os = "macos")]
mod launch_files;
mod lifecycle;
mod menu;
mod pdf;
mod session;
#[cfg(windows)]
mod session_end;
mod shell;
#[cfg(target_os = "macos")]
mod single_instance;
mod update;
#[cfg(windows)]
mod webview2;
mod window;

use std::ffi::OsString;
use std::sync::Arc;

use tauri::{AppHandle, Manager, RunEvent};

use crate::launch::Prewarm;
use crate::shell::Shell;
use crate::update::{Reopen, Tabs, Updates};

fn main() {
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let instance = match single_instance::claim(&context.config().identifier) {
        single_instance::Claim::First(primary) => Some(primary),
        single_instance::Claim::HandedOver => return,
        single_instance::Claim::Alone => None,
    };
    let shell = Shell::new();
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let reopen = update::reopened(&context.config().identifier, &args);
    // The launch file is read while Tauri and the webview start.
    let (prewarm, tabs) = match reopen {
        Some(Reopen { location, tabs }) => (
            location.map(|path| Prewarm::open(path, Arc::clone(shell.events()))),
            Some(tabs),
        ),
        None => (Prewarm::from_args(args, shell.events()), None),
    };

    let builder = tauri::Builder::default();
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        let args = argv.into_iter().skip(1).map(Into::into).collect();
        launch::second_instance(app, args, std::path::Path::new(&cwd));
    }));
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(shell)
        .manage(Updates::default())
        .register_asynchronous_uri_scheme_protocol(images::SCHEME, images::serve)
        .invoke_handler(commands::handler())
        .on_menu_event(menu::on_event)
        .on_window_event(lifecycle::on_window_event)
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            if let Some(primary) = instance {
                let app = app.handle().clone();
                primary.listen(move |args, cwd| launch::second_instance(&app, args, &cwd));
            }
            if let Err(error) = start(app.handle(), prewarm, tabs) {
                failed(&error);
            }
            Ok(())
        });
    match builder.build(context) {
        Ok(app) => app.run(on_run_event),
        Err(error) => failed(&error),
    }
}

fn start(app: &AppHandle, prewarm: Option<Prewarm>, tabs: Option<Tabs>) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        app.set_menu(menu::app_menu(app)?)?;
        lifecycle::macos::intercept_terminate(app);
    }
    #[cfg(windows)]
    if !webview2::installed() {
        dialogs::launch_failed(webview2::MISSING);
        std::process::exit(1);
    }
    let boot = app.state::<Shell>().start(prewarm);
    window::create(app, boot, tabs.as_ref())?;
    #[cfg(feature = "e2e")]
    e2e::listen(app.clone());
    Ok(())
}

fn failed(error: &tauri::Error) -> ! {
    dialogs::launch_failed(&error.to_string());
    std::process::exit(1);
}

#[cfg(target_os = "macos")]
fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::Opened { urls } => launch::opened(app, &urls),
        RunEvent::Reopen { .. } => window::reveal(app),
        _ => {}
    }
}

#[cfg(not(target_os = "macos"))]
fn on_run_event(_app: &AppHandle, _event: RunEvent) {}
