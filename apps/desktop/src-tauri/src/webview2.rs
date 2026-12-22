//! Windows 10 can lack the WebView2 runtime (removed, or an installer run offline). Tauri then
//! fails while creating the window with an error that names no remedy, so the runtime is looked
//! for first.

use webview2_com::Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString;
use webview2_com::take_pwstr;
use windows::core::{PCWSTR, PWSTR};

pub const MISSING: &str = "Markdown-OS needs the Microsoft Edge WebView2 Runtime, which is not \
installed on this computer. Install it from https://go.microsoft.com/fwlink/p/?LinkId=2124703 \
and open Markdown-OS again.";

pub fn installed() -> bool {
    let mut version = PWSTR::null();
    // SAFETY: a null folder asks for the installed runtime; the string it returns is freed by
    // take_pwstr.
    let found =
        unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version) }
            .is_ok();
    // Older loaders answer S_OK with no version when there is no runtime.
    !take_pwstr(version).is_empty() && found
}
