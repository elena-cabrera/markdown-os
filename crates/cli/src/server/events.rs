//! `GET /events`: workspace changes as server-sent events, one JSON `PlatformEvent` per message.

use std::convert::Infallible;

use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use markdown_os_core::WatchEvent;
use tokio::sync::broadcast;
use tokio_stream::wrappers::BroadcastStream;
use tokio_stream::{Stream, StreamExt};

pub async fn stream(
    State(events): State<broadcast::Sender<WatchEvent>>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    Sse::new(messages(events.subscribe())).keep_alive(KeepAlive::default())
}

/// Ends the stream when the client falls behind: its `EventSource` reconnects, and the editor
/// re-checks its documents after any reconnect instead of trusting an incomplete history.
fn messages(
    receiver: broadcast::Receiver<WatchEvent>,
) -> impl Stream<Item = Result<Event, Infallible>> {
    BroadcastStream::new(receiver)
        .map_while(|received| received.ok())
        .filter_map(|event| Event::default().json_data(event).ok().map(Ok))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn delivered(receiver: broadcast::Receiver<WatchEvent>) -> usize {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        runtime
            .block_on(messages(receiver).collect::<Vec<_>>())
            .len()
    }

    #[test]
    fn a_client_that_falls_behind_is_disconnected_to_resync() {
        let (sender, receiver) = broadcast::channel(2);
        for _ in 0..3 {
            sender.send(WatchEvent::FilesChanged).unwrap();
        }
        assert_eq!(delivered(receiver), 0);
    }

    #[test]
    fn events_arrive_while_the_client_keeps_up() {
        let (sender, receiver) = broadcast::channel(4);
        sender.send(WatchEvent::FilesChanged).unwrap();
        sender
            .send(WatchEvent::DocRemoved {
                path: "a.md".into(),
            })
            .unwrap();
        drop(sender);
        assert_eq!(delivered(receiver), 2);
    }
}
