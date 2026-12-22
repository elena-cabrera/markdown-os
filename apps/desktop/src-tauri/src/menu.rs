//! The macOS menu bar, and the items of every menu. Windows has no menu bar: WebView2 handles the
//! edit keys itself and the page handles Ctrl+O.

use serde::Deserialize;
use tauri::menu::MenuEvent;
use tauri::{AppHandle, Manager};

use crate::events::{MenuCommand, ShellEvent};
use crate::shell::Shell;
#[cfg(target_os = "macos")]
pub use bar::{EditItems, app_menu};

/// Whether the page's Undo and Redo can act: in the editor's history, or in a focused text field.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct UndoState {
    pub can_undo: bool,
    pub can_redo: bool,
}

/// Enables Edit › Undo and Redo. Without a menu bar (Windows) there is nothing to update.
pub fn set_undo_state(app: &AppHandle, state: UndoState) {
    #[cfg(target_os = "macos")]
    if let Some(edit) = app.try_state::<EditItems>() {
        let _ = edit.undo.set_enabled(state.can_undo);
        let _ = edit.redo.set_enabled(state.can_redo);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, state);
}

/// Menu bar and context-menu items.
pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let command = match event.id().as_ref() {
        "open" => MenuCommand::Open,
        "close-workspace" => MenuCommand::CloseWorkspace,
        "undo" => MenuCommand::Undo,
        "redo" => MenuCommand::Redo,
        #[cfg(target_os = "macos")]
        "zoom-in" => return bar::zoom(app, |level| level * bar::ZOOM_STEP),
        #[cfg(target_os = "macos")]
        "zoom-out" => return bar::zoom(app, |level| level / bar::ZOOM_STEP),
        #[cfg(target_os = "macos")]
        "zoom-reset" => return bar::zoom(app, |_| 1.0),
        _ => return,
    };
    app.state::<Shell>()
        .events()
        .send(&ShellEvent::Menu { command });
}

#[cfg(target_os = "macos")]
mod bar {
    use std::sync::Mutex;

    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, SubmenuBuilder};
    use tauri::{AppHandle, Manager, Wry};

    use crate::events::lock;
    use crate::window::MAIN;

    pub const ZOOM_STEP: f64 = 1.1;

    /// Edit › Undo and Redo, enabled by the page (`undo_state`).
    pub struct EditItems {
        pub undo: MenuItem<Wry>,
        pub redo: MenuItem<Wry>,
    }
    const ZOOM_RANGE: (f64, f64) = (0.5, 3.0);

    /// Undo and Redo go to the page, which hands them to the editor's history (or to a text field).
    pub fn app_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
        let name = app.package_info().name.clone();
        let about = AboutMetadata {
            name: Some(name.clone()),
            version: Some(app.package_info().version.to_string()),
            ..AboutMetadata::default()
        };
        let item = |id: &str, text: &str, accelerator: Option<&str>| {
            MenuItem::with_id(app, id, text, true, accelerator)
        };
        let app_menu = SubmenuBuilder::new(app, &name)
            .item(&PredefinedMenuItem::about(
                app,
                Some(&format!("About {name}")),
                Some(about),
            )?)
            .separator()
            .item(&PredefinedMenuItem::services(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::hide(app, None)?)
            .item(&PredefinedMenuItem::hide_others(app, None)?)
            .item(&PredefinedMenuItem::show_all(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::quit(app, None)?)
            .build()?;
        let file = SubmenuBuilder::new(app, "File")
            .item(&item("open", "Open...", Some("CmdOrCtrl+O"))?)
            .item(&item("close-workspace", "Back to Picker", None)?)
            .separator()
            .item(&PredefinedMenuItem::close_window(app, Some("Close"))?)
            .build()?;
        // Nothing to undo until the page says otherwise.
        let undo = MenuItem::with_id(app, "undo", "Undo", false, Some("CmdOrCtrl+Z"))?;
        let redo = MenuItem::with_id(app, "redo", "Redo", false, Some("Shift+CmdOrCtrl+Z"))?;
        let edit = SubmenuBuilder::new(app, "Edit")
            .item(&undo)
            .item(&redo)
            .separator()
            .item(&PredefinedMenuItem::cut(app, None)?)
            .item(&PredefinedMenuItem::copy(app, None)?)
            .item(&PredefinedMenuItem::paste(app, None)?)
            .item(&PredefinedMenuItem::delete(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::select_all(app, None)?)
            .build()?;
        let view = SubmenuBuilder::new(app, "View")
            .item(&item("zoom-reset", "Actual Size", Some("CmdOrCtrl+0"))?)
            .item(&item("zoom-in", "Zoom In", Some("CmdOrCtrl+="))?)
            .item(&item("zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?)
            .separator()
            .item(&PredefinedMenuItem::fullscreen(app, None)?)
            .build()?;
        let window = window_menu(app)?;
        app.manage(EditItems { undo, redo });
        Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
    }

    fn window_menu(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
        let menu = SubmenuBuilder::new(app, "Window")
            .item(&PredefinedMenuItem::minimize(app, None)?)
            .item(&PredefinedMenuItem::maximize(app, Some("Zoom"))?)
            .separator()
            .item(&PredefinedMenuItem::bring_all_to_front(app, None)?)
            .build()?;
        menu.set_as_windows_menu_for_nsapp()?;
        Ok(menu)
    }

    static ZOOM: Mutex<f64> = Mutex::new(1.0);

    pub fn zoom(app: &AppHandle, change: impl FnOnce(f64) -> f64) {
        let Some(window) = app.get_webview_window(MAIN) else {
            return;
        };
        let mut level = lock(&ZOOM);
        *level = change(*level).clamp(ZOOM_RANGE.0, ZOOM_RANGE.1);
        let _ = window.set_zoom(*level);
    }
}
