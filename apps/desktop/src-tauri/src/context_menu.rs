//! The native right-click menu. The page says what was clicked and whether Undo and Redo can act;
//! enabled clipboard items are the system's own, so they act on the focused text exactly like the
//! keyboard shortcuts.

use serde::Deserialize;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Manager, WebviewWindow, Wry};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextMenuRequest {
    /// Right-click in text the user can edit.
    editable: bool,
    /// Some text is selected, whitespace included.
    selection: bool,
    can_undo: bool,
    can_redo: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Item {
    /// Sent to the page as a menu command.
    Command(&'static str, &'static str, bool),
    /// The system's own item, which acts on the focused text.
    System(Clipboard),
    /// A system item that cannot act: system items cannot be disabled, so it is a plain item
    /// with the same label.
    Disabled(&'static str),
    Separator,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Clipboard {
    Cut,
    Copy,
    Paste,
    SelectAll,
}

impl Clipboard {
    fn label(self) -> &'static str {
        match self {
            Self::Cut => "Cut",
            Self::Copy => "Copy",
            Self::Paste => "Paste",
            Self::SelectAll => "Select All",
        }
    }

    fn item(self, enabled: bool) -> Item {
        if enabled {
            Item::System(self)
        } else {
            Item::Disabled(self.label())
        }
    }
}

fn items(request: &ContextMenuRequest) -> Vec<Item> {
    if request.editable {
        vec![
            Item::Command("undo", "Undo", request.can_undo),
            Item::Command("redo", "Redo", request.can_redo),
            Item::Separator,
            Clipboard::Cut.item(request.selection),
            Clipboard::Copy.item(request.selection),
            Item::System(Clipboard::Paste),
            Item::Separator,
            Item::System(Clipboard::SelectAll),
        ]
    } else if request.selection {
        vec![Item::System(Clipboard::Copy)]
    } else {
        Vec::new()
    }
}

pub fn popup(window: &WebviewWindow, request: &ContextMenuRequest) -> tauri::Result<()> {
    let items = items(request);
    if items.is_empty() {
        return Ok(());
    }
    let app = window.app_handle();
    let menu = Menu::new(app)?;
    for item in items {
        menu.append(&*native(app, item)?)?;
    }
    window.popup_menu(&menu)
}

fn native(app: &AppHandle, item: Item) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    Ok(match item {
        Item::Command(id, label, enabled) => {
            Box::new(MenuItem::with_id(app, id, label, enabled, None::<&str>)?)
        }
        Item::Disabled(label) => Box::new(MenuItem::new(app, label, false, None::<&str>)?),
        Item::Separator => Box::new(PredefinedMenuItem::separator(app)?),
        Item::System(Clipboard::Cut) => Box::new(PredefinedMenuItem::cut(app, None)?),
        Item::System(Clipboard::Copy) => Box::new(PredefinedMenuItem::copy(app, None)?),
        Item::System(Clipboard::Paste) => Box::new(PredefinedMenuItem::paste(app, None)?),
        Item::System(Clipboard::SelectAll) => Box::new(PredefinedMenuItem::select_all(app, None)?),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(json: &str) -> ContextMenuRequest {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn undo_and_redo_are_enabled_only_when_they_can_act() {
        let fresh = items(&request(
            r#"{"editable":true,"selection":false,"canUndo":false,"canRedo":false}"#,
        ));
        assert_eq!(fresh[0], Item::Command("undo", "Undo", false));
        assert_eq!(fresh[1], Item::Command("redo", "Redo", false));
        let undone = items(&request(
            r#"{"editable":true,"selection":false,"canUndo":false,"canRedo":true}"#,
        ));
        assert_eq!(undone[0], Item::Command("undo", "Undo", false));
        assert_eq!(undone[1], Item::Command("redo", "Redo", true));
        let edited = items(&request(
            r#"{"editable":true,"selection":false,"canUndo":true,"canRedo":false}"#,
        ));
        assert_eq!(edited[0], Item::Command("undo", "Undo", true));
        assert_eq!(edited[1], Item::Command("redo", "Redo", false));
    }

    #[test]
    fn clipboard_items_follow_the_selection() {
        let none = items(&request(
            r#"{"editable":true,"selection":false,"canUndo":true,"canRedo":true}"#,
        ));
        assert_eq!(
            none[3..],
            [
                Item::Disabled("Cut"),
                Item::Disabled("Copy"),
                Item::System(Clipboard::Paste),
                Item::Separator,
                Item::System(Clipboard::SelectAll),
            ]
        );
        let read_only = items(&request(
            r#"{"editable":false,"selection":true,"canUndo":true,"canRedo":true}"#,
        ));
        assert_eq!(read_only, [Item::System(Clipboard::Copy)]);
        let nothing = items(&request(
            r#"{"editable":false,"selection":false,"canUndo":true,"canRedo":true}"#,
        ));
        assert_eq!(nothing, []);
    }
}
