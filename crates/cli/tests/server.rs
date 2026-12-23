mod common;

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use common::{Reply, connect, send};
use markdown_os::server::{Options, Server, Target};
use markdown_os_core::Workspace;
use serde_json::json;
use tempfile::TempDir;

struct Running {
    dir: TempDir,
    port: u16,
    cookie: String,
    token: String,
}

fn start(files: &[(&str, &[u8])]) -> Running {
    let dir = tempfile::tempdir().unwrap();
    for (path, bytes) in files {
        let path = dir.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    let workspace = Workspace::open(dir.path()).unwrap();
    serve(dir, Target::Workspace(workspace))
}

fn serve(dir: TempDir, target: Target) -> Running {
    let server = Server::start(Options {
        target,
        host: "127.0.0.1".into(),
        port: 0,
    })
    .unwrap();
    let port = server.port();
    let url = server.sign_in_url();
    let token = url.rsplit_once("token=").unwrap().1.to_owned();
    let reply = send(port, "GET", &format!("/?token={token}"), &[], b"");
    assert_eq!(reply.status, 303);
    let cookie = reply
        .header("set-cookie")
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    Running {
        dir,
        port,
        cookie,
        token,
    }
}

impl Running {
    fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn get(&self, target: &str) -> Reply {
        send(self.port, "GET", target, &[("Cookie", &self.cookie)], b"")
    }

    fn call(&self, method: &str, target: &str, body: serde_json::Value) -> Reply {
        let origin = self.origin();
        let body = body.to_string();
        send(
            self.port,
            method,
            target,
            &[
                ("Cookie", &self.cookie),
                ("Origin", &origin),
                ("Content-Type", "application/json"),
            ],
            body.as_bytes(),
        )
    }

    fn upload(&self, target: &str, bytes: &[u8]) -> Reply {
        let origin = self.origin();
        send(
            self.port,
            "POST",
            target,
            &[
                ("Cookie", &self.cookie),
                ("Origin", &origin),
                ("Content-Type", "image/png"),
            ],
            bytes,
        )
    }
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

// Security

#[test]
fn foreign_host_headers_are_refused() {
    let server = start(&[("a.md", b"a")]);
    for host in [
        "evil.example:80",
        &format!("evil.example:{}", server.port),
        "127.0.0.1:1",
    ] {
        let reply = send(
            server.port,
            "GET",
            "/api/files",
            &[("Host", host), ("Cookie", &server.cookie)],
            b"",
        );
        assert_eq!(reply.status, 421, "{host}");
    }
    let localhost = format!("localhost:{}", server.port);
    let reply = send(
        server.port,
        "GET",
        "/api/files",
        &[("Host", &localhost), ("Cookie", &server.cookie)],
        b"",
    );
    assert_eq!(reply.status, 200);
}

#[test]
fn every_route_needs_the_token() {
    let server = start(&[("a.md", b"a")]);
    for target in [
        "/",
        "/api/files",
        "/api/doc?path=a.md",
        "/events",
        "/assets/x.js",
    ] {
        assert_eq!(
            send(server.port, "GET", target, &[], b"").status,
            403,
            "{target}"
        );
        let wrong = format!("markdown-os-{}=0000", server.port);
        assert_eq!(
            send(server.port, "GET", target, &[("Cookie", &wrong)], b"").status,
            403,
            "{target}"
        );
    }
    assert_eq!(
        send(server.port, "GET", "/?token=nope", &[], b"").status,
        403
    );
}

#[test]
fn signing_in_sets_a_strict_cookie_and_cleans_the_url() {
    let server = start(&[("a.md", b"a")]);
    let reply = send(
        server.port,
        "GET",
        &format!("/?file=a.md&token={}", server.token),
        &[],
        b"",
    );
    assert_eq!(reply.status, 303);
    assert_eq!(reply.header("location"), Some("/?file=a.md"));
    let cookie = reply.header("set-cookie").unwrap();
    assert!(
        cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"),
        "{cookie}"
    );
}

#[test]
fn writes_need_the_same_origin() {
    let server = start(&[("a.md", b"a")]);
    let body = json!({"path": "a.md", "text": "hacked", "baseRevision": null}).to_string();
    for origin in [Some("http://evil.example"), Some("null"), None] {
        let mut headers = vec![
            ("Cookie", server.cookie.as_str()),
            ("Content-Type", "application/json"),
        ];
        if let Some(origin) = origin {
            headers.push(("Origin", origin));
        }
        let reply = send(server.port, "PUT", "/api/doc", &headers, body.as_bytes());
        assert_eq!(reply.status, 403, "{origin:?}");
    }
    assert_eq!(
        fs::read_to_string(server.dir.path().join("a.md")).unwrap(),
        "a"
    );
}

#[test]
fn cross_site_requests_and_preflights_get_nothing() {
    let server = start(&[("a.md", b"a")]);
    let reply = send(
        server.port,
        "GET",
        "/api/doc?path=a.md",
        &[("Cookie", &server.cookie), ("Sec-Fetch-Site", "cross-site")],
        b"",
    );
    assert_eq!(reply.status, 403);
    let reply = send(
        server.port,
        "OPTIONS",
        "/api/doc",
        &[
            ("Origin", "http://evil.example"),
            ("Access-Control-Request-Method", "PUT"),
        ],
        b"",
    );
    assert!(reply.header("access-control-allow-origin").is_none());
    assert_ne!(reply.status, 200);
}

#[test]
fn json_routes_refuse_form_and_text_bodies() {
    let server = start(&[("a.md", b"a")]);
    let origin = server.origin();
    let body = json!({"path": "a.md", "text": "x", "baseRevision": null}).to_string();
    let reply = send(
        server.port,
        "PUT",
        "/api/doc",
        &[
            ("Cookie", &server.cookie),
            ("Origin", &origin),
            ("Content-Type", "text/plain"),
        ],
        body.as_bytes(),
    );
    assert_eq!(reply.status, 415);
    assert_eq!(
        fs::read_to_string(server.dir.path().join("a.md")).unwrap(),
        "a"
    );
}

// API

#[test]
fn documents_round_trip_byte_for_byte() {
    let server = start(&[("docs/a.md", "\u{feff}# A\r\n".as_bytes())]);
    assert_eq!(server.get("/api/files").json(), json!(["docs/a.md"]));
    let doc = server.get("/api/doc?path=docs%2Fa.md").json();
    assert_eq!(doc["text"], "\u{feff}# A\r\n");
    let reply = server.call(
        "PUT",
        "/api/doc",
        json!({"path": "docs/a.md", "text": "# B\r\n", "baseRevision": doc["revision"]}),
    );
    assert_eq!(reply.status, 200);
    assert!(reply.json()["revision"].is_string());
    assert_eq!(
        fs::read(server.dir.path().join("docs/a.md")).unwrap(),
        b"# B\r\n"
    );
}

#[test]
fn a_stale_revision_is_a_conflict() {
    let server = start(&[("a.md", b"a")]);
    let reply = server.call(
        "PUT",
        "/api/doc",
        json!({"path": "a.md", "text": "x", "baseRevision": "0000000000000000"}),
    );
    assert_eq!(reply.status, 409);
    assert_eq!(reply.json()["code"], "conflict");
    assert_eq!(
        fs::read_to_string(server.dir.path().join("a.md")).unwrap(),
        "a"
    );
}

#[test]
fn errors_carry_platform_error_codes() {
    let server = start(&[("a.md", b"a"), ("bad.md", b"\xff")]);
    let cases = [
        (server.get("/api/doc?path=missing.md"), 404, "not-found"),
        (server.get("/api/doc?path=..%2Fx.md"), 400, "invalid-path"),
        (server.get("/api/doc?path=bad.md"), 422, "not-utf8"),
        (
            server.call("POST", "/api/doc", json!({"path": "a.md", "text": ""})),
            409,
            "exists",
        ),
        (
            server.call(
                "POST",
                "/api/rename",
                json!({"from": "a.md", "to": "a.txt"}),
            ),
            400,
            "invalid-path",
        ),
    ];
    for (reply, status, code) in cases {
        assert_eq!(reply.status, status, "{}", reply.text());
        assert_eq!(reply.json()["code"], code);
        assert!(reply.json()["message"].is_string());
    }
}

#[test]
fn encoded_paths_cannot_leave_the_workspace() {
    let server = start(&[("docs/a.md", b"a")]);
    for target in [
        "/api/doc?path=%2e%2e%2fx.md",
        "/api/doc?path=..%5Cx.md",
        "/api/doc?path=%2Fetc%2Fpasswd.md",
        "/api/doc?path=C%3Ax.md",
        "/api/doc?path=a.md%3Astream",
        "/api/doc?path=docs%2Fa.md%00.md",
        "/api/image?doc=docs%2Fa.md&src=..%252F..%252Fpic.png",
        "/api/image?doc=docs%2Fa.md&src=%2e%2e%5c%2e%2e%5cpic.png",
        "/api/image?doc=docs%2Fa.md&src=file%3A%2F%2F%2Fetc%2Fpasswd",
    ] {
        let reply = server.get(target);
        assert_eq!(reply.status, 400, "{target}: {}", reply.text());
        assert_eq!(reply.json()["code"], "invalid-path", "{target}");
    }
}

#[test]
fn unauthorised_bodies_are_refused_before_they_are_read() {
    let server = start(&[("a.md", b"a")]);
    let mut stream = TcpStream::connect(("127.0.0.1", server.port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let head = format!(
        "PUT /api/doc HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nOrigin: {}\r\n\
         Content-Type: application/json\r\nContent-Length: 4000000000\r\n\r\n",
        server.port,
        server.origin()
    );
    stream.write_all(head.as_bytes()).unwrap();
    let mut status = String::new();
    BufReader::new(stream).read_line(&mut status).unwrap();
    assert!(status.contains(" 403 "), "{status}");
}

#[test]
fn create_rename_and_delete() {
    let server = start(&[]);
    let reply = server.call(
        "POST",
        "/api/doc",
        json!({"path": "notes/new.md", "text": "n"}),
    );
    assert_eq!(reply.status, 200);
    assert_eq!(reply.json()["path"], "notes/new.md");
    let reply = server.call(
        "POST",
        "/api/rename",
        json!({"from": "notes/new.md", "to": "notes/renamed.md"}),
    );
    assert_eq!(reply.status, 204);
    let origin = server.origin();
    let reply = send(
        server.port,
        "DELETE",
        "/api/doc?path=notes%2Frenamed.md",
        &[("Cookie", &server.cookie), ("Origin", &origin)],
        b"",
    );
    assert_eq!(reply.status, 204);
    assert!(!server.dir.path().join("notes/renamed.md").exists());
}

#[test]
fn images_are_stored_next_to_the_root_and_served_back() {
    let server = start(&[("docs/page.md", b"")]);
    let reply = server.upload("/api/image?doc=docs%2Fpage.md&name=shot.png", PNG);
    assert_eq!(reply.status, 200, "{}", reply.text());
    let src = reply.json()["src"].as_str().unwrap().to_owned();
    assert!(src.starts_with("../images/shot-"), "{src}");
    let image = server.get(&format!(
        "/api/image?doc=docs%2Fpage.md&src={}",
        src.replace('/', "%2F")
    ));
    assert_eq!(image.status, 200);
    assert_eq!(image.header("content-type"), Some("image/png"));
    assert_eq!(image.body, PNG);

    let reply = server.upload(
        "/api/image?doc=docs%2Fpage.md&name=x.png",
        b"<html>not an image</html>",
    );
    assert_eq!(reply.json()["code"], "unsupported");
    let too_big = vec![0u8; 10 * 1024 * 1024 + 1];
    assert_eq!(
        server
            .upload("/api/image?doc=docs%2Fpage.md&name=x.png", &too_big)
            .status,
        413
    );
}

#[test]
fn svg_images_cannot_run_scripts() {
    let server = start(&[
        ("a.md", b""),
        (
            "logo.svg",
            b"<svg xmlns='http://www.w3.org/2000/svg'><script>x()</script></svg>",
        ),
    ]);
    let reply = server.get("/api/image?doc=a.md&src=logo.svg");
    assert_eq!(reply.status, 200);
    assert_eq!(reply.header("content-type"), Some("image/svg+xml"));
    assert!(
        reply
            .header("content-security-policy")
            .unwrap()
            .contains("sandbox")
    );
    assert_eq!(reply.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(server.get("/api/image?doc=a.md&src=a.md").status, 400);
}

#[test]
fn the_page_inlines_the_boot_payload_or_explains_the_missing_bundle() {
    let server = start(&[("a.md", b"# A")]);
    let reply = server.get("/?file=a.md");
    let page = reply.text();
    if reply.status == 503 {
        assert!(page.contains("pnpm build:cli"), "{page}");
        return;
    }
    assert_eq!(reply.status, 200);
    let csp = reply.header("content-security-policy").unwrap();
    let nonce = csp
        .split("'nonce-")
        .nth(1)
        .unwrap()
        .split('\'')
        .next()
        .unwrap();
    assert!(page.contains(&format!("<script nonce=\"{nonce}\">window.__MDOS_BOOT__=")));
    assert!(page.contains(r#""kind":"folder""#));
    assert!(page.contains(r##""text":"# A""##));
    assert_eq!(reply.header("cache-control"), Some("no-store"));
}

#[test]
fn external_changes_arrive_as_server_sent_events() {
    let server = start(&[("a.md", b"v1")]);
    assert_eq!(server.get("/api/doc?path=a.md").status, 200);
    let stream = connect(
        server.port,
        "GET",
        "/events",
        &[("Cookie", &server.cookie)],
        b"",
    );
    let mut lines = BufReader::new(stream).lines();
    let head: Vec<String> = lines
        .by_ref()
        .map_while(Result::ok)
        .take_while(|line| !line.is_empty())
        .collect();
    assert!(head[0].contains("200"), "{head:?}");
    assert!(
        head.iter()
            .any(|line| line.eq_ignore_ascii_case("content-type: text/event-stream"))
    );
    // The watcher starts after the first listing; give it a moment before editing.
    std::thread::sleep(Duration::from_millis(500));
    fs::write(server.dir.path().join("a.md"), "v2").unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    let found = lines
        .map_while(Result::ok)
        .take_while(|_| Instant::now() < deadline)
        .any(|line| line.contains(r#"data: {"type":"doc-changed","path":"a.md"}"#));
    assert!(found);
}

#[test]
fn the_browser_storage_editor_has_no_file_api() {
    let dir = tempfile::tempdir().unwrap();
    let server = serve(dir, Target::Browser);
    assert_eq!(server.get("/api/files").status, 404);
    assert_eq!(server.get("/events").status, 404);
    let reply = server.get("/");
    if reply.status == 200 {
        assert!(reply.text().contains(r#""kind":"browser""#));
    }
}

#[test]
fn a_busy_port_moves_to_the_next_one() {
    let busy = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = busy.local_addr().unwrap().port();
    let dir = tempfile::tempdir().unwrap();
    let server = Server::start(Options {
        target: Target::Workspace(Workspace::open(dir.path()).unwrap()),
        host: "127.0.0.1".into(),
        port,
    })
    .unwrap();
    assert!(server.port() > port);
    assert!(
        server
            .sign_in_url()
            .starts_with(&format!("http://127.0.0.1:{}/?token=", server.port()))
    );
}
