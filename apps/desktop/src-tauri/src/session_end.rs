//! Windows logoff and shutdown. Windows asks every window with `WM_QUERYENDSESSION`, then ends
//! the process soon after `WM_ENDSESSION`, without the close request the page answers on quit.
//! The page is told to write its pending edits at the question, the earliest moment there is.

use tauri::{AppHandle, Manager, WebviewWindow};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::WM_QUERYENDSESSION;

use crate::events::ShellEvent;
use crate::shell::Shell;

const SUBCLASS_ID: usize = 1;

pub fn listen(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    // Lives as long as the window, which lives as long as the app.
    let app = Box::into_raw(Box::new(window.app_handle().clone()));
    // SAFETY: called on the UI thread that owns the window; `app` is never freed.
    unsafe {
        let _ = SetWindowSubclass(hwnd, Some(subclass), SUBCLASS_ID, app as usize);
    }
}

unsafe extern "system" fn subclass(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    app: usize,
) -> LRESULT {
    if message == WM_QUERYENDSESSION {
        // SAFETY: `app` is the AppHandle leaked in `listen`.
        let app = unsafe { &*(app as *const AppHandle) };
        app.state::<Shell>().events().send(&ShellEvent::SaveNow);
    }
    // SAFETY: forwards the message to the window's own procedure, as subclasses must.
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}
