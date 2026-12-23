//! The `markdown-os` binary as people run it.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

const BIN: &str = env!("CARGO_BIN_EXE_markdown-os");

fn run(args: &[&str], dir: &Path, stdin: &str) -> Output {
    let mut child = Command::new(BIN)
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(stdin.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn stdout(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn stderr(output: &Output) -> String {
    String::from_utf8_lossy(&output.stderr).into_owned()
}

#[test]
fn version_and_help() {
    let dir = tempfile::tempdir().unwrap();
    let output = run(&["--version"], dir.path(), "");
    assert!(output.status.success());
    assert_eq!(
        stdout(&output).trim(),
        format!("markdown-os {}", env!("CARGO_PKG_VERSION"))
    );
    let help = stdout(&run(&["--help"], dir.path(), ""));
    assert!(help.contains("Open and edit markdown files in a local browser UI."));
    for command in ["open <path>", "web", "example [output]"] {
        assert!(help.contains(command), "{command}");
    }
}

#[test]
fn opening_a_missing_path_or_another_file_type_fails_with_code_2() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("notes.txt"), "x").unwrap();
    let output = run(&["open", "missing.md"], dir.path(), "");
    assert_eq!(output.status.code(), Some(2));
    assert!(
        stderr(&output).contains("Path does not exist: "),
        "{}",
        stderr(&output)
    );
    let output = run(&["open", "notes.txt"], dir.path(), "");
    assert_eq!(output.status.code(), Some(2));
    assert!(stderr(&output).contains("Only markdown files are supported (.md, .markdown)."));
    let output = run(&["frobnicate"], dir.path(), "");
    assert_eq!(output.status.code(), Some(2));
}

#[test]
fn example_writes_the_showcase() {
    let dir = tempfile::tempdir().unwrap();
    let output = run(&["example"], dir.path(), "");
    assert!(output.status.success(), "{}", stderr(&output));
    let path = fs::canonicalize(dir.path()).unwrap().join("example.md");
    let text = fs::read_to_string(&path).unwrap();
    assert!(text.contains("Markdown-OS Showcase"));
    for fence in ["```python", "```javascript", "```mermaid"] {
        assert!(text.contains(fence), "{fence}");
    }
    let printed = stdout(&output);
    let shown = printed
        .lines()
        .find_map(|line| line.trim().strip_prefix("Created example file: "))
        .unwrap_or_else(|| panic!("{printed}"));
    // The same file, however the system spells it: Windows may print a short (8.3) path.
    assert_eq!(fs::canonicalize(shown).unwrap(), path);
    assert!(printed.contains("Next step:"));
    assert!(printed.contains(&format!("  markdown-os open {shown}")));
}

#[test]
fn example_into_a_folder_uses_example_md() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("out")).unwrap();
    assert!(run(&["example", "out"], dir.path(), "").status.success());
    assert!(dir.path().join("out/example.md").is_file());
}

#[test]
fn example_asks_before_overwriting() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("example.md"), "mine").unwrap();
    for answer in ["n\n", "\n", ""] {
        let output = run(&["example"], dir.path(), answer);
        assert!(output.status.success());
        assert!(stdout(&output).contains("already exists. Overwrite? [y/N]"));
        assert!(stdout(&output).contains("Cancelled."));
        assert_eq!(
            fs::read_to_string(dir.path().join("example.md")).unwrap(),
            "mine"
        );
    }
    assert!(run(&["example"], dir.path(), "y\n").status.success());
    assert!(
        fs::read_to_string(dir.path().join("example.md"))
            .unwrap()
            .contains("Markdown-OS Showcase")
    );
    fs::write(dir.path().join("example.md"), "mine").unwrap();
    let output = run(&["example", "--force"], dir.path(), "");
    assert!(!stdout(&output).contains("Overwrite?"));
    assert!(
        fs::read_to_string(dir.path().join("example.md"))
            .unwrap()
            .contains("Markdown-OS Showcase")
    );
}

#[test]
fn example_reports_write_errors_with_code_1() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("file"), "").unwrap();
    let output = run(&["example", "file/inside/example.md"], dir.path(), "");
    assert_eq!(output.status.code(), Some(1));
    assert!(stderr(&output).contains("Failed to create example file:"));
}

/// Starting a server needs a browser stand-in, which is a shell script.
#[cfg(unix)]
mod browser {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::process::{Child, Command, Stdio};
    use std::time::{Duration, Instant};

    use super::BIN;

    /// Kills the server when the test ends, also on failure.
    struct Killed(Child);

    impl Drop for Killed {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// The browser is a script that records the URL and requests it immediately, which only works
    /// if the server was already listening when the browser was started.
    #[test]
    fn the_browser_opens_once_the_server_listens() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("notes.md"), "# Notes").unwrap();
        let browser = dir.path().join("browser.sh");
        fs::write(
            &browser,
            "#!/bin/sh\necho \"$1\" > url.txt\ncurl -s -o /dev/null -w '%{http_code}' \"$1\" > status.txt\n",
        )
        .unwrap();
        fs::set_permissions(&browser, fs::Permissions::from_mode(0o755)).unwrap();
        let busy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = busy.local_addr().unwrap().port().to_string();
        let child = Command::new(BIN)
            .args(["open", "notes.md", "--port", &port])
            .current_dir(dir.path())
            .env("BROWSER", &browser)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let _server = Killed(child);
        let status_file = dir.path().join("status.txt");
        let deadline = Instant::now() + Duration::from_secs(10);
        while fs::read_to_string(&status_file).map_or(true, |s| s.is_empty()) {
            assert!(Instant::now() < deadline, "the browser was never opened");
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(fs::read_to_string(&status_file).unwrap(), "303");
        let url = fs::read_to_string(dir.path().join("url.txt")).unwrap();
        assert!(url.starts_with("http://127.0.0.1:"), "{url}");
        assert!(
            !url.starts_with(&format!("http://127.0.0.1:{port}/")),
            "the busy port was reused: {url}"
        );
    }
}

#[test]
fn a_non_loopback_host_warns_who_can_reach_the_files() {
    let dir = tempfile::tempdir().unwrap();
    // 192.0.2.1 (TEST-NET-1) is never a local address: binding fails right after the warning.
    let output = run(
        &["open", ".", "--host", "192.0.2.1", "--port", "8999"],
        dir.path(),
        "",
    );
    assert!(!output.status.success());
    assert!(
        stdout(&output).contains(
            "WARNING: Binding to a non-loopback address. Anyone on the network who gets the link can read and change these files."
        ),
        "{}",
        stdout(&output)
    );
    assert!(!stdout(&output).contains("without authentication"));
}
