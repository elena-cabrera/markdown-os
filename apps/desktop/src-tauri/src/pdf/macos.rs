//! `NSPrintOperation` on the WKWebView, saving to a file. It paginates with WebKit's print layout
//! (`@page`, `break-*`), unlike `createPDF`, which makes one tall page.

use std::cell::RefCell;
use std::ffi::c_void;
use std::path::PathBuf;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{
    AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel,
};
use objc2_app_kit::{
    NSPrintInfo, NSPrintJobDisposition, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob,
};
use objc2_foundation::{NSSize, NSString, NSURL};
use objc2_web_kit::WKWebView;
use tauri::WebviewWindow;

use super::{Done, page};

const POINTS_PER_MM: f64 = 72.0 / 25.4;

define_class!(
    // SAFETY: NSObject has no subclassing requirements and the class does not implement Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MarkdownOsPrintDelegate"]
    #[ivars = RefCell<Option<Done>>]
    struct PrintDelegate;

    impl PrintDelegate {
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: &NSPrintOperation, success: Bool, _context: *mut c_void) {
            if let Some(done) = self.ivars().borrow_mut().take() {
                let result = if success.as_bool() {
                    Ok(())
                } else {
                    Err("The PDF could not be written.".to_owned())
                };
                let _ = done.send(result);
            }
        }
    }

    unsafe impl NSObjectProtocol for PrintDelegate {}
);

impl PrintDelegate {
    fn new(mtm: MainThreadMarker, done: Done) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(RefCell::new(Some(done)));
        // SAFETY: NSObject's designated initialiser.
        unsafe { msg_send![super(this), init] }
    }
}

thread_local! {
    /// The print operation does not retain its delegate: it lives here until the next export.
    static DELEGATE: RefCell<Option<Retained<PrintDelegate>>> = const { RefCell::new(None) };
}

/// True while an export has not reported back; replacing its delegate then would free it
/// under the running operation.
fn exporting() -> bool {
    DELEGATE.with(|slot| {
        slot.borrow()
            .as_ref()
            .is_some_and(|delegate| delegate.ivars().borrow().is_some())
    })
}

pub fn start(window: &WebviewWindow, path: PathBuf, done: Done) -> Result<(), String> {
    window
        .with_webview(move |webview| {
            let Some(mtm) = MainThreadMarker::new() else {
                let _ = done.send(Err("The PDF export did not start.".into()));
                return;
            };
            // SAFETY: `inner` is the WKWebView, alive on the main thread for this call.
            let web_view = unsafe { &*webview.inner().cast::<WKWebView>() };
            if let Err(message) = run(mtm, web_view, &path, done.clone()) {
                let _ = done.send(Err(message));
            }
        })
        .map_err(|error| error.to_string())
}

fn run(
    mtm: MainThreadMarker,
    web_view: &WKWebView,
    path: &std::path::Path,
    done: Done,
) -> Result<(), String> {
    if exporting() {
        return Err("A PDF export is already running.".to_owned());
    }
    let window = web_view
        .window()
        .ok_or_else(|| "The window is not ready.".to_owned())?;
    let info = print_info(path);
    // SAFETY: the operation, view and window are used on the main thread while retained.
    unsafe {
        let operation: Retained<NSPrintOperation> = web_view.printOperationWithPrintInfo(&info);
        operation.setShowsPrintPanel(false);
        operation.setShowsProgressPanel(false);
        // WebKit's printing view starts with an empty frame, which makes macOS 26 trap
        // (Apple developer forums thread 811901).
        if let Some(view) = operation.view() {
            view.setFrame(web_view.bounds());
        }
        let delegate = PrintDelegate::new(mtm, done);
        operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            &window,
            Some(&*delegate as &AnyObject),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
        DELEGATE.with(|slot| slot.replace(Some(delegate)));
    }
    Ok(())
}

/// A4 with the stylesheet's margins, saved to `path` instead of printed.
fn print_info(path: &std::path::Path) -> Retained<NSPrintInfo> {
    // SAFETY: a fresh copy of the shared print info, configured before use.
    unsafe {
        let info = NSPrintInfo::initWithDictionary(
            NSPrintInfo::alloc(),
            &NSPrintInfo::sharedPrintInfo().dictionary(),
        );
        info.setPaperSize(NSSize::new(
            page::WIDTH_MM * POINTS_PER_MM,
            page::HEIGHT_MM * POINTS_PER_MM,
        ));
        info.setTopMargin(page::MARGIN_Y_MM * POINTS_PER_MM);
        info.setBottomMargin(page::MARGIN_Y_MM * POINTS_PER_MM);
        info.setLeftMargin(page::MARGIN_X_MM * POINTS_PER_MM);
        info.setRightMargin(page::MARGIN_X_MM * POINTS_PER_MM);
        let dictionary = info.dictionary();
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        dictionary.setObject_forKey(
            NSPrintSaveJob,
            ProtocolObject::from_ref(NSPrintJobDisposition),
        );
        dictionary.setObject_forKey(&*url, ProtocolObject::from_ref(NSPrintJobSavingURL));
        info
    }
}
