//! Closing and quitting. Every way out of the process (Cmd+Q, the Dock's Quit, logging out,
//! closing the window on Windows) first asks the page to save (`close-requested`). The page
//! acknowledges at once (`defer_close`), then answers with `finish_close`: quit, or stay because
//! the user chose to keep unsaved changes. A page that does not acknowledge within
//! [`QUIT_TIMEOUT`] is not running, and the app quits without it. On macOS closing the window only
//! hides it, as other Mac editors do. While an update installs, a quit waits for its outcome: the
//! page saved before the install began.

use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Window, WindowEvent};

use crate::events::{ShellEvent, lock};
use crate::shell::Shell;
use crate::window;

/// A running page acknowledges in milliseconds; this only matters when it does not.
const QUIT_TIMEOUT: Duration = Duration::from_secs(5);
/// Saving takes milliseconds. A page still busy after this is asking the user something, which
/// a hidden window would keep out of sight.
const REVEAL_AFTER: Duration = Duration::from_millis(500);
const POLL: Duration = Duration::from_millis(100);

#[derive(Default)]
pub struct Closing {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    phase: Phase,
    /// Counts requests, so the watch of an earlier request leaves a later one alone.
    request: u64,
    /// A quit was asked for while an update was installing.
    quit_after_update: bool,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Phase {
    #[default]
    Open,
    /// The page was told and has not acknowledged yet.
    Asking,
    /// The page is saving, or asking the user.
    Answering,
    /// The app may quit.
    Done,
    /// An update is installing; the app quits once it is in place.
    Updating,
}

impl Closing {
    /// True when the app may quit now; otherwise the page is asked first and [`finish`] quits.
    pub fn request(&self, app: &AppHandle) -> bool {
        let mut state = lock(&self.state);
        match state.phase {
            Phase::Done => true,
            Phase::Asking | Phase::Answering => false,
            Phase::Updating => {
                state.quit_after_update = true;
                false
            }
            Phase::Open => {
                state.phase = Phase::Asking;
                state.request += 1;
                let request = state.request;
                drop(state);
                app.state::<Shell>()
                    .events()
                    .send(&ShellEvent::CloseRequested);
                let app = app.clone();
                thread::spawn(move || watch(&app, request));
                false
            }
        }
    }

    /// A new page replaced the one that was asked (a reload, or its process ended): ask again.
    pub fn page_replaced(&self, app: &AppHandle) {
        let mut state = lock(&self.state);
        if !matches!(state.phase, Phase::Asking | Phase::Answering) {
            return;
        }
        state.phase = Phase::Open;
        drop(state);
        self.request(app);
    }

    /// The page got `close-requested` and is handling it.
    pub fn acknowledge(&self) {
        let mut state = lock(&self.state);
        if state.phase == Phase::Asking {
            state.phase = Phase::Answering;
        }
    }

    /// Ends the request: quit, or back to open. False when nobody was asking.
    fn settle(&self, quit: bool) -> bool {
        let mut state = lock(&self.state);
        if !matches!(state.phase, Phase::Asking | Phase::Answering) {
            return false;
        }
        state.phase = if quit { Phase::Done } else { Phase::Open };
        true
    }

    /// An update is about to install. False when the app is quitting already.
    pub fn begin_update(&self) -> bool {
        let mut state = lock(&self.state);
        if state.phase != Phase::Open {
            return false;
        }
        state.phase = Phase::Updating;
        state.quit_after_update = false;
        true
    }

    /// The update is in place: quit without asking the page, which saved before it began. Or
    /// nothing was installed: a quit asked for meanwhile goes to the page now.
    pub fn end_update(&self, app: &AppHandle, installed: bool) {
        let mut state = lock(&self.state);
        if state.phase != Phase::Updating {
            return;
        }
        let quit_asked = std::mem::take(&mut state.quit_after_update);
        state.phase = if installed { Phase::Done } else { Phase::Open };
        drop(state);
        match (installed, quit_asked) {
            // AppKit is waiting for the answer to the quit it asked about.
            #[cfg(target_os = "macos")]
            (true, true) => macos::reply_terminate(true),
            (true, _) => quit(app),
            (false, true) => {
                self.request(app);
            }
            (false, false) => {}
        }
    }

    /// The phase of `request`, or None once a later request or an answer replaced it.
    fn pending(&self, request: u64) -> Option<Phase> {
        let state = lock(&self.state);
        (state.request == request && matches!(state.phase, Phase::Asking | Phase::Answering))
            .then_some(state.phase)
    }
}

/// Quits when the page never acknowledges, and shows the window when the page may be asking.
fn watch(app: &AppHandle, request: u64) {
    let closing = &app.state::<Shell>().closing;
    let started = Instant::now();
    loop {
        thread::sleep(POLL);
        match closing.pending(request) {
            None => return,
            Some(Phase::Answering) if started.elapsed() >= REVEAL_AFTER => {
                window::reveal(app);
                return;
            }
            Some(Phase::Asking) if started.elapsed() >= QUIT_TIMEOUT => {
                finish(app, true);
                return;
            }
            Some(_) => {}
        }
    }
}

/// Quits the way the Quit menu item does (macOS) or the window's close button does (Windows).
pub fn quit(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    macos::terminate(app);
    #[cfg(not(target_os = "macos"))]
    app.exit(0);
}

/// The page's answer: quit, or stay open.
pub fn finish(app: &AppHandle, quit: bool) {
    if !app.state::<Shell>().closing.settle(quit) {
        return;
    }
    #[cfg(target_os = "macos")]
    macos::reply_terminate(quit);
    #[cfg(not(target_os = "macos"))]
    if quit {
        app.exit(0);
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if cfg!(target_os = "macos") {
        api.prevent_close();
        let _ = window.hide();
    } else if !window.state::<Shell>().closing.request(window.app_handle()) {
        api.prevent_close();
    }
}

/// AppKit quits through `-[NSApplication terminate:]`, which asks the app delegate
/// `applicationShouldTerminate:`. Tao's delegate does not answer it, so it is added here.
#[cfg(target_os = "macos")]
pub mod macos {
    use std::sync::OnceLock;

    use objc2::ffi::class_addMethod;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{MainThreadMarker, sel};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
    use tauri::{AppHandle, Manager};

    use crate::shell::Shell;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    type ShouldTerminate = unsafe extern "C-unwind" fn(
        *mut AnyObject,
        Sel,
        *mut AnyObject,
    ) -> NSApplicationTerminateReply;

    pub fn intercept_terminate(app: &AppHandle) {
        let _ = APP.set(app.clone());
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Some(delegate) = NSApplication::sharedApplication(mtm).delegate() else {
            return;
        };
        let delegate: &AnyObject = (*delegate).as_ref();
        let class: *const AnyClass = delegate.class();
        let method: ShouldTerminate = should_terminate;
        // SAFETY: the class is tao's delegate, which has no such method yet; the types string
        // matches `-(NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)`.
        unsafe {
            class_addMethod(
                class.cast_mut(),
                sel!(applicationShouldTerminate:),
                std::mem::transmute::<ShouldTerminate, Imp>(method),
                c"Q@:@".as_ptr(),
            );
        }
    }

    unsafe extern "C-unwind" fn should_terminate(
        _this: *mut AnyObject,
        _cmd: Sel,
        _sender: *mut AnyObject,
    ) -> NSApplicationTerminateReply {
        match APP.get() {
            Some(app) if !app.state::<Shell>().closing.request(app) => {
                NSApplicationTerminateReply::TerminateLater
            }
            _ => NSApplicationTerminateReply::TerminateNow,
        }
    }

    /// Sends `terminate:` the way the Quit menu item does: from the run loop, outside tao's event
    /// handler and the main dispatch queue, both of which AppKit's quit sequence needs free.
    pub fn terminate(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let ns_app = NSApplication::sharedApplication(mtm);
            let nothing: *const AnyObject = std::ptr::null();
            // SAFETY: `terminate:` takes one object argument; nil is allowed.
            let _: () = unsafe {
                objc2::msg_send![&*ns_app, performSelectorOnMainThread: sel!(terminate:), withObject: nothing, waitUntilDone: false]
            };
        });
    }

    /// Replies from a fresh main-queue turn: inside one of tao's callbacks AppKit's
    /// `applicationWillTerminate:` would re-enter tao's handler and hang.
    pub fn reply_terminate(quit: bool) {
        dispatch2::DispatchQueue::main().exec_async(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(quit);
            }
        });
    }
}
