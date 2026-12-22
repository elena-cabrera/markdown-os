//! Watcher behaviour with real files. Each test waits for events with a deadline, then checks
//! that nothing else arrives during a quiet period longer than the debounce.

use std::fs;
use std::path::Path;
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use markdown_os_core::{Watch, WatchEvent, Workspace};
use tempfile::TempDir;

const DEADLINE: Duration = Duration::from_secs(5);
const QUIET: Duration = Duration::from_millis(800);

struct Watched {
    dir: TempDir,
    workspace: Workspace,
    events: Receiver<WatchEvent>,
    _watch: Watch,
}

impl Watched {
    fn folder(files: &[(&str, &str)]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        for (path, text) in files {
            write(&dir.path().join(path), text);
        }
        let workspace = Workspace::open(dir.path()).unwrap();
        Self::start(dir, workspace)
    }

    fn start(dir: TempDir, workspace: Workspace) -> Self {
        let (sender, events) = mpsc::channel();
        let watch = workspace
            .watch(move |event| {
                let _ = sender.send(event);
            })
            .unwrap();
        // Let the backend register before the test touches files.
        thread::sleep(Duration::from_millis(300));
        Self {
            dir,
            workspace,
            events,
            _watch: watch,
        }
    }

    fn path(&self, rel: &str) -> std::path::PathBuf {
        self.dir.path().join(rel)
    }

    /// Events until `expected` have all arrived, then everything else within the quiet period.
    fn expect(&self, expected: &[WatchEvent]) -> Vec<WatchEvent> {
        let mut seen = Vec::new();
        let end = Instant::now() + DEADLINE;
        while !expected.iter().all(|event| seen.contains(event)) {
            let left = end.saturating_duration_since(Instant::now());
            match self.events.recv_timeout(left) {
                Ok(event) => seen.push(event),
                Err(_) => panic!("expected {expected:?}, got {seen:?}"),
            }
        }
        seen.extend(self.quiet());
        seen
    }

    fn quiet(&self) -> Vec<WatchEvent> {
        let mut seen = Vec::new();
        while let Ok(event) = self.events.recv_timeout(QUIET) {
            seen.push(event);
        }
        seen
    }
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn changed(path: &str) -> WatchEvent {
    WatchEvent::DocChanged { path: path.into() }
}

fn removed(path: &str) -> WatchEvent {
    WatchEvent::DocRemoved { path: path.into() }
}

#[test]
fn an_external_edit_of_an_open_document_is_reported_once() {
    let watched = Watched::folder(&[("doc.md", "v1")]);
    watched.workspace.read("doc.md").unwrap();
    write(&watched.path("doc.md"), "v2");
    assert_eq!(watched.expect(&[changed("doc.md")]), [changed("doc.md")]);
}

#[test]
fn our_own_writes_are_not_reported() {
    let watched = Watched::folder(&[("doc.md", "v1")]);
    let mut revision = watched.workspace.read("doc.md").unwrap().revision;
    for text in ["v2", "v3", "v4"] {
        revision = watched
            .workspace
            .write("doc.md", text, Some(&revision))
            .unwrap();
    }
    watched.workspace.create("new.md", "n").unwrap();
    watched.workspace.rename("new.md", "renamed.md").unwrap();
    watched.workspace.delete("renamed.md").unwrap();
    assert_eq!(watched.quiet(), []);
}

#[test]
fn an_external_edit_right_after_our_write_is_still_reported() {
    let watched = Watched::folder(&[("doc.md", "v1"), ("other.md", "o1")]);
    let revision = watched.workspace.read("doc.md").unwrap().revision;
    watched.workspace.read("other.md").unwrap();
    watched
        .workspace
        .write("doc.md", "mine", Some(&revision))
        .unwrap();
    write(&watched.path("other.md"), "o2");
    write(&watched.path("doc.md"), "theirs");
    let events = watched.expect(&[changed("doc.md"), changed("other.md")]);
    assert_eq!(events.len(), 2, "{events:?}");
}

#[test]
fn an_atomic_replace_by_another_editor_is_an_edit() {
    let watched = Watched::folder(&[("doc.md", "v1")]);
    watched.workspace.read("doc.md").unwrap();
    write(&watched.path(".doc.md.swp"), "v2");
    fs::rename(watched.path(".doc.md.swp"), watched.path("doc.md")).unwrap();
    assert_eq!(watched.expect(&[changed("doc.md")]), [changed("doc.md")]);
}

#[test]
fn rewriting_the_same_content_is_not_a_change() {
    let watched = Watched::folder(&[("doc.md", "same")]);
    watched.workspace.read("doc.md").unwrap();
    write(&watched.path("doc.md"), "same");
    assert_eq!(watched.quiet(), []);
}

#[test]
fn new_and_deleted_files_change_the_file_list() {
    let watched = Watched::folder(&[("doc.md", "x"), ("unopened.md", "u")]);
    watched.workspace.read("doc.md").unwrap();
    write(&watched.path("sub/new.md"), "n");
    assert_eq!(
        watched.expect(&[WatchEvent::FilesChanged]),
        [WatchEvent::FilesChanged]
    );
    fs::remove_file(watched.path("doc.md")).unwrap();
    fs::remove_file(watched.path("unopened.md")).unwrap();
    let events = watched.expect(&[removed("doc.md"), WatchEvent::FilesChanged]);
    assert_eq!(events, [removed("doc.md"), WatchEvent::FilesChanged]);
}

#[test]
fn a_deleted_document_that_comes_back_is_reported_as_changed() {
    let watched = Watched::folder(&[("doc.md", "v1")]);
    watched.workspace.read("doc.md").unwrap();
    fs::remove_file(watched.path("doc.md")).unwrap();
    watched.expect(&[removed("doc.md")]);
    write(&watched.path("doc.md"), "v2");
    watched.expect(&[changed("doc.md"), WatchEvent::FilesChanged]);
}

#[test]
fn moving_a_folder_updates_the_documents_inside() {
    let watched = Watched::folder(&[("docs/a.md", "a"), ("docs/b.md", "b")]);
    watched.workspace.read("docs/a.md").unwrap();
    fs::rename(watched.path("docs"), watched.path("guides")).unwrap();
    watched.expect(&[removed("docs/a.md"), WatchEvent::FilesChanged]);
}

#[test]
fn edits_to_two_documents_in_one_burst_are_both_reported() {
    let watched = Watched::folder(&[("a.md", "a"), ("b.md", "b")]);
    watched.workspace.read("a.md").unwrap();
    watched.workspace.read("b.md").unwrap();
    write(&watched.path("a.md"), "a2");
    write(&watched.path("b.md"), "b2");
    let events = watched.expect(&[changed("a.md"), changed("b.md")]);
    assert_eq!(events.len(), 2, "{events:?}");
}

/// Like `git checkout` of another branch: hundreds of files rewritten, removed and added at once.
#[test]
fn a_burst_across_many_files_reports_each_open_document_once() {
    let names: Vec<String> = (0..300).map(|n| format!("notes/{n:03}.md")).collect();
    let files: Vec<(&str, &str)> = names.iter().map(|name| (name.as_str(), "v1")).collect();
    let watched = Watched::folder(&files);
    watched.workspace.read("notes/000.md").unwrap();
    watched.workspace.read("notes/299.md").unwrap();
    watched.workspace.read("notes/150.md").unwrap();
    for name in &names[..250] {
        write(&watched.path(name), "v2");
    }
    for name in &names[250..] {
        fs::remove_file(watched.path(name)).unwrap();
    }
    for n in 0..100 {
        write(&watched.path(&format!("new/{n}.md")), "n");
    }
    let events = watched.expect(&[
        changed("notes/000.md"),
        changed("notes/150.md"),
        removed("notes/299.md"),
        WatchEvent::FilesChanged,
    ]);
    let doc_events = events
        .iter()
        .filter(|event| **event != WatchEvent::FilesChanged)
        .count();
    assert_eq!(doc_events, 3, "{events:?}");
}

#[test]
fn removing_the_workspace_folder_removes_its_documents() {
    let watched = Watched::folder(&[("doc.md", "x"), ("sub/other.md", "y")]);
    watched.workspace.read("doc.md").unwrap();
    watched.workspace.read("sub/other.md").unwrap();
    fs::remove_dir_all(watched.dir.path()).unwrap();
    let events = watched.expect(&[
        removed("doc.md"),
        removed("sub/other.md"),
        WatchEvent::FilesChanged,
    ]);
    assert_eq!(events.len(), 3, "{events:?}");
}

#[test]
fn ignored_folders_and_other_files_are_silent() {
    let watched = Watched::folder(&[("doc.md", "x")]);
    watched.workspace.list();
    write(&watched.path("node_modules/pkg/README.md"), "r");
    write(&watched.path(".git/COMMIT_EDITMSG.md"), "c");
    write(&watched.path("notes.txt"), "t");
    assert_eq!(watched.quiet(), []);
}

#[test]
fn a_file_workspace_watches_only_its_document() {
    let dir = tempfile::tempdir().unwrap();
    write(&dir.path().join("one.md"), "1");
    write(&dir.path().join("two.md"), "2");
    let workspace = Workspace::open(&dir.path().join("one.md")).unwrap();
    let watched = Watched::start(dir, workspace);
    watched.workspace.read("one.md").unwrap();
    write(&watched.path("two.md"), "2b");
    write(&watched.path("three.md"), "3");
    assert_eq!(watched.quiet(), []);
    write(&watched.path(".one.md.tmp"), "1b");
    fs::rename(watched.path(".one.md.tmp"), watched.path("one.md")).unwrap();
    assert_eq!(watched.expect(&[changed("one.md")]), [changed("one.md")]);
}

fn renamed(from: &str, to: &str) -> WatchEvent {
    WatchEvent::DocRenamed {
        from: from.into(),
        to: to.into(),
    }
}

fn names(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect()
}

#[test]
fn a_case_only_rename_by_another_program_is_a_rename() {
    let watched = Watched::folder(&[("Notes.md", "n")]);
    watched.workspace.read("Notes.md").unwrap();
    fs::rename(watched.path("Notes.md"), watched.path("notes.md")).unwrap();
    let events = watched.expect(&[renamed("Notes.md", "notes.md")]);
    assert_eq!(
        events,
        [renamed("Notes.md", "notes.md"), WatchEvent::FilesChanged]
    );
    watched.workspace.write("notes.md", "n2", None).unwrap();
    assert_eq!(names(watched.dir.path()), ["notes.md"]);
    assert_eq!(watched.quiet(), []);
}

#[test]
fn a_file_workspace_follows_a_case_only_rename_of_its_document() {
    let dir = tempfile::tempdir().unwrap();
    write(&dir.path().join("Notes.md"), "n");
    let workspace = Workspace::open(&dir.path().join("Notes.md")).unwrap();
    let watched = Watched::start(dir, workspace);
    watched.workspace.read("Notes.md").unwrap();
    fs::rename(watched.path("Notes.md"), watched.path("notes.md")).unwrap();
    watched.expect(&[renamed("Notes.md", "notes.md")]);
    assert_eq!(watched.workspace.info().file.as_deref(), Some("notes.md"));
    assert!(
        watched
            .workspace
            .info()
            .location
            .unwrap()
            .ends_with("notes.md")
    );
    watched.workspace.write("notes.md", "n2", None).unwrap();
    assert_eq!(names(watched.dir.path()), ["notes.md"]);
    assert_eq!(fs::read_to_string(watched.path("notes.md")).unwrap(), "n2");
}

#[test]
fn a_case_only_rename_with_new_content_is_also_a_change() {
    let watched = Watched::folder(&[("Notes.md", "n")]);
    watched.workspace.read("Notes.md").unwrap();
    write(&watched.path(".tmp"), "edited");
    fs::remove_file(watched.path("Notes.md")).unwrap();
    fs::rename(watched.path(".tmp"), watched.path("notes.md")).unwrap();
    let events = watched.expect(&[renamed("Notes.md", "notes.md"), changed("notes.md")]);
    assert!(!events.contains(&removed("Notes.md")), "{events:?}");
}
