//! The local HTTP server: the embedded editor, the JSON API and live events, behind [`guard`].

mod api;
mod assets;
mod events;
mod guard;
mod page;

use std::io;
use std::net::{IpAddr, TcpListener};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};

use axum::Router;
use axum::extract::{Query, State};
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use markdown_os_core::{Boot, Os, Watch, WatchEvent, Workspace, WorkspaceInfo};
use serde::Deserialize;
use tokio::sync::broadcast;

use self::guard::Guard;

/// What the editor works on.
pub enum Target {
    /// Files on disk.
    Workspace(Workspace),
    /// Documents in the browser's own storage (`markdown-os web`).
    Browser,
}

pub struct Options {
    pub target: Target,
    pub host: String,
    /// First port to try; the next free one is used when it is taken.
    pub port: u16,
}

pub struct Server {
    host: String,
    port: u16,
    token: String,
    thread: JoinHandle<io::Result<()>>,
}

impl Server {
    /// Binds the socket, then serves on a background thread. When this returns, the URL works.
    pub fn start(options: Options) -> io::Result<Self> {
        let listener = bind(&options.host, options.port)?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let token = random_hex(32)?;
        let guard = Arc::new(Guard::new(token.clone(), &options.host, port));
        let app = router(options.target).layer(middleware::from_fn_with_state(guard, guard::check));
        let thread = thread::Builder::new()
            .name("markdown-os-http".into())
            .spawn(move || {
                let runtime = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .max_blocking_threads(4)
                    .build()?;
                runtime.block_on(async move {
                    let listener = tokio::net::TcpListener::from_std(listener)?;
                    axum::serve(listener, app).await
                })
            })?;
        Ok(Self {
            host: options.host,
            port,
            token,
            thread,
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// The address with the token that signs the browser in.
    pub fn sign_in_url(&self) -> String {
        format!("{}/?token={}", address(&self.host, self.port), self.token)
    }

    /// Serves until the process ends.
    pub fn wait(self) -> io::Result<()> {
        self.thread
            .join()
            .unwrap_or_else(|_| Err(io::Error::other("the server stopped unexpectedly")))
    }
}

/// Where people reach the server; a server on every interface is reached through `localhost`.
fn address(host: &str, port: u16) -> String {
    let host = match host.parse::<IpAddr>() {
        Ok(ip) if ip.is_unspecified() => "localhost".to_owned(),
        Ok(IpAddr::V6(ip)) => format!("[{ip}]"),
        _ => host.to_owned(),
    };
    format!("http://{host}:{port}")
}

/// Binds `host:port`, or the next free port.
fn bind(host: &str, port: u16) -> io::Result<TcpListener> {
    let mut port = port;
    loop {
        match TcpListener::bind((host, port)) {
            Err(error)
                if error.kind() == io::ErrorKind::AddrInUse && port != 0 && port < u16::MAX =>
            {
                port += 1;
            }
            result => return result,
        }
    }
}

fn random_hex(bytes: usize) -> io::Result<String> {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(buffer.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Everything `GET /` needs to build the boot payload.
struct Session {
    workspace: Option<Arc<Workspace>>,
    /// The folder listing, once the background walk has finished.
    files: Arc<OnceLock<Vec<String>>>,
    /// Kept alive for as long as the server runs.
    watch: Arc<Mutex<Option<Watch>>>,
}

fn router(target: Target) -> Router {
    let Target::Workspace(workspace) = target else {
        let session = Session {
            workspace: None,
            files: Arc::default(),
            watch: Arc::default(),
        };
        return Router::new()
            .route("/", get(index))
            .with_state(Arc::new(session))
            .fallback(assets::serve);
    };
    let workspace = Arc::new(workspace);
    let (events, _) = broadcast::channel(1024);
    let session = Session {
        workspace: Some(Arc::clone(&workspace)),
        files: Arc::default(),
        watch: Arc::default(),
    };
    prepare(&workspace, &session, events.clone());
    Router::new()
        .route("/", get(index))
        .with_state(Arc::new(session))
        .route("/events", get(events::stream).with_state(events))
        .merge(api::routes(workspace))
        .fallback(assets::serve)
}

/// Lists the folder, then starts watching it, without delaying the first request. Listing first
/// lets the watcher start from that listing instead of walking the tree again.
fn prepare(workspace: &Arc<Workspace>, session: &Session, events: broadcast::Sender<WatchEvent>) {
    let workspace = Arc::clone(workspace);
    let files = Arc::clone(&session.files);
    let watch = Arc::clone(&session.watch);
    thread::spawn(move || {
        let _ = files.set(workspace.list());
        let started = workspace.watch(move |event| {
            let _ = events.send(event);
        });
        match started {
            Ok(started) => *watch.lock().unwrap_or_else(|e| e.into_inner()) = Some(started),
            Err(error) => eprintln!("Live reload is off: {error}"),
        }
    });
}

#[derive(Deserialize)]
struct IndexQuery {
    file: Option<String>,
}

async fn index(State(session): State<Arc<Session>>, Query(query): Query<IndexQuery>) -> Response {
    let workspace_info = session
        .workspace
        .as_ref()
        .map_or_else(WorkspaceInfo::browser, |workspace| workspace.info());
    let first_doc = workspace_info.file.clone().or(query.file);
    let doc = match (&session.workspace, first_doc) {
        (Some(workspace), Some(path)) => {
            let workspace = Arc::clone(workspace);
            tokio::task::spawn_blocking(move || workspace.read(&path).ok())
                .await
                .ok()
                .flatten()
        }
        _ => None,
    };
    let files = match &workspace_info.file {
        Some(file) => Some(vec![file.clone()]),
        None if session.workspace.is_some() => session.files.get().cloned(),
        None => None,
    };
    let boot = Boot {
        workspace: workspace_info,
        files,
        doc,
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        os: Os::current(),
    };
    match random_hex(16) {
        Ok(nonce) => page::render(&boot, &nonce),
        Err(_) => axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browsers_reach_a_server_on_every_interface_through_localhost() {
        assert_eq!(address("0.0.0.0", 8000), "http://localhost:8000");
        assert_eq!(address("::", 8000), "http://localhost:8000");
        assert_eq!(address("::1", 8001), "http://[::1]:8001");
        assert_eq!(address("127.0.0.1", 8000), "http://127.0.0.1:8000");
        assert_eq!(address("my-mac.local", 80), "http://my-mac.local:80");
    }
}
