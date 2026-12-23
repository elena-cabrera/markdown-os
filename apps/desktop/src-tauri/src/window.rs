//! The one window. It is created hidden with the boot payload inlined and shown once the page
//! has painted, so the first frame the user sees is the document.

use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use markdown_os_core::Boot;
use tauri::webview::Color;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalRect, PhysicalSize, Theme, Url, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

use crate::boot_script;
use crate::shell::Shell;
use crate::update::Tabs;

pub const MAIN: &str = "main";
const TITLE: &str = "Markdown-OS";
/// If the page never says it painted (a script error), the window is shown anyway.
const SHOW_FALLBACK: Duration = Duration::from_millis(1500);

/// `tabs`: after an update, the tabs the previous version had open.
pub fn create(app: &AppHandle, boot: Boot, tabs: Option<&Tabs>) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title(TITLE)
        .inner_size(1400.0, 900.0)
        .min_inner_size(960.0, 640.0)
        .visible(false)
        // Files dropped on the window reach the page as HTML5 drops (import, images).
        .disable_drag_drop_handler()
        .on_navigation(is_app_url)
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        .initialization_script(boot_script::script(boot, tabs))
        .build()?;
    #[cfg(windows)]
    {
        crate::dropped::listen(&window);
        crate::session_end::listen(&window);
    }
    fit_to_screen(&window);
    let dark = window.theme().is_ok_and(|theme| theme == Theme::Dark);
    let _ = window.set_background_color(Some(background(dark)));
    // A hidden WKWebView does not render, so the page could never report a painted frame.
    #[cfg(target_os = "macos")]
    {
        macos::set_transparent(&window, true);
        let _ = window.show();
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(SHOW_FALLBACK);
        if let Some(window) = app.get_webview_window(MAIN) {
            page_ready(&window);
        }
    });
    Ok(window)
}

/// Shows the window the first time; later calls do nothing.
pub fn page_ready(window: &WebviewWindow) {
    if !window.state::<Shell>().mark_shown() {
        return;
    }
    #[cfg(target_os = "macos")]
    macos::set_transparent(window, false);
    let _ = window.show();
    let _ = window.set_focus();
    if std::env::var_os("MARKDOWN_OS_BENCH").is_some_and(|value| value == "1") {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        println!("BENCH_READY {}", now.as_millis());
    }
}

/// Brings the window back: Dock click, a second launch, a file opened from Finder.
pub fn reveal(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    // Before the first paint the window stays hidden; `page_ready` shows it.
    if !window.state::<Shell>().is_shown() {
        return;
    }
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// 1400×900 does not fit every screen: a 1366×768 laptop, or 1920×1080 at 150 % scaling. A window
/// that would reach past the work area is made to fit it, and centred there.
fn fit_to_screen(window: &WebviewWindow) {
    let (Ok(Some(monitor)), Ok(inner), Ok(outer)) = (
        window.current_monitor(),
        window.inner_size(),
        window.outer_size(),
    ) else {
        return;
    };
    if let Some((position, size)) = fitted(inner, outer, *monitor.work_area()) {
        let _ = window.set_size(size);
        let _ = window.set_position(position);
    }
}

/// The inner size and outer position that fit a window of `inner` and `outer` size in `area`,
/// or None when it fits already.
fn fitted(
    inner: PhysicalSize<u32>,
    outer: PhysicalSize<u32>,
    area: PhysicalRect<i32, u32>,
) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
    if outer.width <= area.size.width && outer.height <= area.size.height {
        return None;
    }
    let frame_width = outer.width.saturating_sub(inner.width);
    let frame_height = outer.height.saturating_sub(inner.height);
    let width = outer.width.min(area.size.width);
    let height = outer.height.min(area.size.height);
    let offset = |free: u32| i32::try_from(free / 2).unwrap_or(0);
    let position = PhysicalPosition::new(
        area.position.x + offset(area.size.width - width),
        area.position.y + offset(area.size.height - height),
    );
    let size = PhysicalSize::new(
        width.saturating_sub(frame_width),
        height.saturating_sub(frame_height),
    );
    Some((position, size))
}

/// The title bar follows the theme the user chose; None follows the system again.
pub fn set_theme(window: &WebviewWindow, dark: Option<bool>) {
    let theme = dark.map(|dark| if dark { Theme::Dark } else { Theme::Light });
    let _ = window.set_theme(theme);
}

/// The page itself, never a URL it might navigate to (a dropped file, a link).
fn is_app_url(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => {
            let host = url.host_str();
            host == Some("tauri.localhost") || (tauri::is_dev() && host == Some("localhost"))
        }
        _ => false,
    }
}

/// The `--bg` of the Default Light and Default Dark themes, which follow the system.
fn background(dark: bool) -> Color {
    if dark {
        Color(0x12, 0x12, 0x12, 0xff)
    } else {
        Color(0xf5, 0xf5, 0xf5, 0xff)
    }
}

/// The window is on screen from the start, fully transparent until the page has painted.
#[cfg(target_os = "macos")]
mod macos {
    use objc2_app_kit::NSWindow;
    use tauri::WebviewWindow;

    pub fn set_transparent(window: &WebviewWindow, transparent: bool) {
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(pointer) = target.ns_window() {
                // SAFETY: tao's NSWindow, alive while the window is, used on the main thread.
                let ns_window = unsafe { &*pointer.cast::<NSWindow>() };
                ns_window.setAlphaValue(if transparent { 0.0 } else { 1.0 });
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> PhysicalRect<i32, u32> {
        PhysicalRect {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(width, height),
        }
    }

    #[test]
    fn a_window_that_fits_is_left_alone() {
        let inner = PhysicalSize::new(1400, 900);
        let outer = PhysicalSize::new(1416, 939);
        assert_eq!(fitted(inner, outer, rect(0, 0, 2560, 1400)), None);
    }

    #[test]
    fn a_window_larger_than_the_work_area_is_shrunk_and_centred() {
        // 1400×900 at 150 % on 1920×1080, above a 48 px taskbar.
        let inner = PhysicalSize::new(2100, 1350);
        let outer = PhysicalSize::new(2116, 1389);
        let (position, size) = fitted(inner, outer, rect(0, 0, 1920, 1032)).unwrap();
        assert_eq!(size, PhysicalSize::new(1904, 993));
        assert_eq!(position, PhysicalPosition::new(0, 0));
        // Only too tall, on a second monitor to the right.
        let (position, size) = fitted(
            PhysicalSize::new(1400, 900),
            PhysicalSize::new(1400, 928),
            rect(1920, 25, 1440, 875),
        )
        .unwrap();
        assert_eq!(size, PhysicalSize::new(1400, 847));
        assert_eq!(position, PhysicalPosition::new(1940, 25));
    }
}
