//! The native right-click menu. The page says what was clicked; enabled clipboard items are the
//! system's own, so they act on the focused text exactly like the keyboard shortcuts.

use serde::Deserialize;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{Manager, WebviewWindow, Wry};

#[derive(Deserialize)]
pub struct ContextMenuRequest {
    /// Right-click in text the user can edit.
    editable: bool,
    /// Some text is selected, whitespace included.
    selection: bool,
}

pub fn popup(window: &WebviewWindow, request: ContextMenuRequest) -> tauri::Result<()> {
    let app = window.app_handle();
    let menu = Menu::new(app)?;
    if request.editable {
        menu.append(&MenuItem::with_id(app, "undo", "Undo", true, None::<&str>)?)?;
        menu.append(&MenuItem::with_id(app, "redo", "Redo", true, None::<&str>)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        menu.append(&*clipboard_item(
            window,
            "Cut",
            request.selection,
            PredefinedMenuItem::cut,
        )?)?;
        menu.append(&*clipboard_item(
            window,
            "Copy",
            request.selection,
            PredefinedMenuItem::copy,
        )?)?;
        menu.append(&PredefinedMenuItem::paste(app, None)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        menu.append(&PredefinedMenuItem::select_all(app, None)?)?;
    } else if request.selection {
        menu.append(&PredefinedMenuItem::copy(app, None)?)?;
    } else {
        return Ok(());
    }
    window.popup_menu(&menu)
}

/// System items cannot be disabled, so a disabled one is a plain item with the same label.
fn clipboard_item(
    window: &WebviewWindow,
    label: &str,
    enabled: bool,
    system: fn(&tauri::AppHandle, Option<&str>) -> tauri::Result<PredefinedMenuItem<Wry>>,
) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    let app = window.app_handle();
    Ok(if enabled {
        Box::new(system(app, None)?)
    } else {
        Box::new(MenuItem::new(app, label, false, None::<&str>)?)
    })
}
