//! The files a later launch was asked to open by Launch Services (`open -n -a … file.md`, which
//! starts a new process even with the app running). Those arrive as an Apple event, not as
//! arguments, and only once AppKit finishes launching, so this process starts AppKit for that
//! long, without a Dock icon, before it hands the files to the running app.

use std::cell::RefCell;
use std::path::PathBuf;

use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationPolicy, NSApplicationDelegate, NSEvent,
    NSEventModifierFlags, NSEventType,
};
use objc2_foundation::{NSArray, NSNotification, NSObject, NSObjectProtocol, NSPoint, NSURL};

#[derive(Default)]
struct Ivars {
    files: RefCell<Vec<PathBuf>>,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and `Receiver` does not implement Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Ivars]
    struct Receiver;

    unsafe impl NSObjectProtocol for Receiver {}

    unsafe impl NSApplicationDelegate for Receiver {
        #[unsafe(method(application:openURLs:))]
        fn open_urls(&self, _application: &NSApplication, urls: &NSArray<NSURL>) {
            let files = urls.iter().filter_map(|url| {
                let path = url.path()?.to_string();
                url.isFileURL().then(|| PathBuf::from(path))
            });
            self.ivars().files.borrow_mut().extend(files);
        }

        /// The open-documents event, if there is one, came before: stop `run`.
        #[unsafe(method(applicationDidFinishLaunching:))]
        fn did_finish_launching(&self, _notification: &NSNotification) {
            let app = NSApplication::sharedApplication(self.mtm());
            app.stop(None);
            // `stop:` takes effect after the next event.
            let wake = NSEvent::otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2(
                NSEventType::ApplicationDefined,
                NSPoint::new(0.0, 0.0),
                NSEventModifierFlags::empty(),
                0.0,
                0,
                None,
                0,
                0,
                0,
            );
            if let Some(wake) = wake {
                app.postEvent_atStart(&wake, false);
            }
        }
    }
);

impl Receiver {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(Ivars::default());
        // SAFETY: NSObject's designated initialiser.
        unsafe { msg_send![super(this), init] }
    }
}

/// The files of the open-documents event this process was launched with. AppKit delivers it
/// before it reports that launching finished. Empty when launched without one, or off the main
/// thread.
pub fn launched_with() -> Vec<PathBuf> {
    let Some(mtm) = MainThreadMarker::new() else {
        return Vec::new();
    };
    let app = NSApplication::sharedApplication(mtm);
    app.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
    let receiver = Receiver::new(mtm);
    app.setDelegate(Some(ProtocolObject::from_ref(&*receiver)));
    app.run();
    app.setDelegate(None);
    receiver.ivars().files.take()
}
