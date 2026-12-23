//! `PlatformEvent`s for the page (`packages/app/src/platform/types.ts`), over the channel the page
//! hands to the `subscribe` command. Events sent before the page subscribes wait for it.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;

/// The events that come from the shell. File-system events are `markdown_os_core::WatchEvent`.
#[derive(Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum ShellEvent {
    OpenPath {
        path: String,
    },
    Menu {
        command: MenuCommand,
    },
    CloseRequested,
    /// Windows is logging off or shutting down; it ends the process without a close request.
    #[cfg_attr(not(windows), allow(dead_code))]
    SaveNow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MenuCommand {
    Open,
    CloseWorkspace,
    Undo,
    Redo,
}

#[derive(Default)]
pub struct Events {
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    channel: Option<Channel<Value>>,
    waiting: Vec<Value>,
}

impl Events {
    pub fn send(&self, event: &impl Serialize) {
        let Ok(value) = serde_json::to_value(event) else {
            return;
        };
        let mut inner = lock(&self.inner);
        match &inner.channel {
            // A failed send means the page went away; the next page subscribes again.
            Some(channel) => {
                let _ = channel.send(value);
            }
            None => inner.waiting.push(value),
        }
    }

    /// A (re)loaded page listens from now on.
    pub fn subscribe(&self, channel: Channel<Value>) {
        let mut inner = lock(&self.inner);
        for value in inner.waiting.drain(..) {
            let _ = channel.send(value);
        }
        inner.channel = Some(channel);
    }
}

/// A panic while holding the lock cannot leave the data half-updated, so keep using it.
pub fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}
