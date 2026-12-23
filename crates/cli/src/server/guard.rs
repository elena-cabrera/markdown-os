//! Keeps other web pages away from the workspace.
//!
//! - `Host` must name this server, which defeats DNS rebinding.
//! - Requests from other sites, and writes from any other origin, are refused. There is no CORS.
//! - Every request needs the per-run token. The URL printed in the terminal carries it once; the
//!   server turns it into an HttpOnly, SameSite=Strict cookie and redirects to the clean URL.

use std::net::IpAddr;
use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{Html, IntoResponse, Response};

pub struct Guard {
    token: String,
    cookie: String,
    port: u16,
    bind_host: String,
}

const TOKEN_PARAM: &str = "token";

const NEEDS_TOKEN: &str = "<!doctype html><meta charset=utf-8><title>Markdown-OS</title>\
<p>Open the link that <code>markdown-os</code> printed in the terminal.</p>";

impl Guard {
    pub fn new(token: String, bind_host: &str, port: u16) -> Self {
        Self {
            token,
            // Cookies ignore ports, so two servers on one machine need different names.
            cookie: format!("markdown-os-{port}"),
            port,
            bind_host: bind_host.to_ascii_lowercase(),
        }
    }

    fn allows_host(&self, host: &str) -> bool {
        let host = host.to_ascii_lowercase();
        // Browsers leave out the default port; a colon after `]` is not part of an IPv6 address.
        let (name, port) = match host.rsplit_once(':') {
            Some((name, port)) if !port.ends_with(']') => (name, port.parse().ok()),
            _ => (host.as_str(), Some(80)),
        };
        if port != Some(self.port) {
            return false;
        }
        let ip = name
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<IpAddr>()
            .ok();
        let listens_everywhere = self
            .bind_host
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_unspecified());
        name == "localhost"
            || name == self.bind_host
            || ip.is_some_and(|ip| ip.is_loopback() || listens_everywhere)
            || ip.is_some_and(|ip| Some(ip) == self.bind_host.parse().ok())
    }

    fn has_cookie(&self, headers: &HeaderMap) -> bool {
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .flat_map(|value| value.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .any(|(name, value)| name == self.cookie && same_secret(value, &self.token))
    }
}

pub async fn check(State(guard): State<Arc<Guard>>, request: Request, next: Next) -> Response {
    let mut response = decide(&guard, request, next).await;
    let headers = response.headers_mut();
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        "cross-origin-resource-policy",
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    response
}

async fn decide(guard: &Guard, request: Request, next: Next) -> Response {
    let headers = request.headers();
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    if !guard.allows_host(host) {
        return (StatusCode::MISDIRECTED_REQUEST, "Unknown host.").into_response();
    }
    let fetch_site = headers
        .get("sec-fetch-site")
        .and_then(|value| value.to_str().ok());
    if matches!(fetch_site, Some("cross-site" | "same-site")) {
        return (
            StatusCode::FORBIDDEN,
            "Requests from other sites are not allowed.",
        )
            .into_response();
    }
    let is_read = matches!(*request.method(), Method::GET | Method::HEAD);
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    let same_origin =
        origin.is_some_and(|origin| origin.eq_ignore_ascii_case(&format!("http://{host}")));
    if (!is_read || origin.is_some()) && !same_origin {
        return (
            StatusCode::FORBIDDEN,
            "Requests from other origins are not allowed.",
        )
            .into_response();
    }
    if request.uri().path() == "/"
        && let Some(token) = query_param(request.uri().query(), TOKEN_PARAM)
    {
        if !same_secret(token, &guard.token) {
            return (StatusCode::FORBIDDEN, Html(NEEDS_TOKEN)).into_response();
        }
        return sign_in(guard, request.uri().query());
    }
    if !guard.has_cookie(headers) {
        return (StatusCode::FORBIDDEN, Html(NEEDS_TOKEN)).into_response();
    }
    next.run(request).await
}

/// Sets the cookie and sends the browser to the same URL without the token.
fn sign_in(guard: &Guard, query: Option<&str>) -> Response {
    let kept: Vec<&str> = query
        .unwrap_or_default()
        .split('&')
        .filter(|pair| !pair.is_empty() && pair.split('=').next() != Some(TOKEN_PARAM))
        .collect();
    let location = if kept.is_empty() {
        "/".to_owned()
    } else {
        format!("/?{}", kept.join("&"))
    };
    let cookie = format!(
        "{}={}; Path=/; HttpOnly; SameSite=Strict",
        guard.cookie, guard.token
    );
    let mut response = StatusCode::SEE_OTHER.into_response();
    let headers = response.headers_mut();
    if let (Ok(location), Ok(cookie)) = (
        HeaderValue::from_str(&location),
        HeaderValue::from_str(&cookie),
    ) {
        headers.insert(header::LOCATION, location);
        headers.insert(header::SET_COOKIE, cookie);
    }
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn query_param<'a>(query: Option<&'a str>, name: &str) -> Option<&'a str> {
    query?
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find_map(|(key, value)| (key == name).then_some(value))
}

/// Compares without leaking the position of the first difference through timing.
fn same_secret(given: &str, expected: &str) -> bool {
    given.len() == expected.len()
        && given
            .bytes()
            .zip(expected.bytes())
            .fold(0u8, |diff, (a, b)| diff | (a ^ b))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_names_and_the_bound_host_are_allowed() {
        let guard = Guard::new("t".into(), "127.0.0.1", 8000);
        for host in [
            "127.0.0.1:8000",
            "localhost:8000",
            "LOCALHOST:8000",
            "[::1]:8000",
        ] {
            assert!(guard.allows_host(host), "{host}");
        }
        for host in [
            "evil.example:8000",
            "127.0.0.1:8001",
            "127.0.0.1",
            "",
            "10.0.0.2:8000",
        ] {
            assert!(!guard.allows_host(host), "{host}");
        }
    }

    #[test]
    fn a_server_on_every_interface_accepts_ip_literals_but_not_names() {
        let guard = Guard::new("t".into(), "0.0.0.0", 9000);
        assert!(guard.allows_host("192.168.1.20:9000"));
        assert!(guard.allows_host("localhost:9000"));
        assert!(!guard.allows_host("attacker.example:9000"));
    }

    #[test]
    fn an_explicit_host_name_is_allowed() {
        let guard = Guard::new("t".into(), "my-mac.local", 8000);
        assert!(guard.allows_host("my-mac.local:8000"));
        assert!(!guard.allows_host("other.local:8000"));
    }

    #[test]
    fn browsers_leave_out_port_80() {
        let guard = Guard::new("t".into(), "127.0.0.1", 80);
        assert!(guard.allows_host("localhost"));
        assert!(guard.allows_host("127.0.0.1:80"));
        assert!(guard.allows_host("[::1]"));
        assert!(!guard.allows_host("evil.example"));
        let other_port = Guard::new("t".into(), "127.0.0.1", 8000);
        assert!(!other_port.allows_host("localhost"));
    }

    #[test]
    fn secrets_compare_exactly() {
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abd", "abc"));
        assert!(!same_secret("ab", "abc"));
    }
}
