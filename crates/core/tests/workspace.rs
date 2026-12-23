use std::fs;
use std::path::Path;

use markdown_os_core::{ErrorCode, ImageType, Workspace, WorkspaceKind, revision};
use tempfile::TempDir;

fn folder(files: &[(&str, &[u8])]) -> (TempDir, Workspace) {
    let dir = tempfile::tempdir().unwrap();
    for (path, bytes) in files {
        let path = dir.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    let workspace = Workspace::open(dir.path()).unwrap();
    (dir, workspace)
}

fn code<T: std::fmt::Debug>(result: markdown_os_core::Result<T>) -> ErrorCode {
    result.expect_err("expected an error").code
}

fn leftovers(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".tmp") || name.ends_with(".lock"))
        .collect()
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

// Opening

#[test]
fn opening_a_markdown_file_gives_file_mode_with_its_canonical_path() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("Notes.MD"), "x").unwrap();
    let workspace = Workspace::open(&dir.path().join("Notes.MD")).unwrap();
    let info = workspace.info();
    assert_eq!(info.kind, WorkspaceKind::File);
    assert_eq!(info.file.as_deref(), Some("Notes.MD"));
    let canonical = fs::canonicalize(dir.path().join("Notes.MD")).unwrap();
    let location = info.location.unwrap();
    assert_eq!(fs::canonicalize(&location).unwrap(), canonical);
    // People read this path, so it has no verbatim prefix on Windows.
    assert!(!location.starts_with(r"\\?\"), "{location}");
    assert_eq!(workspace.list(), ["Notes.MD"]);
}

#[test]
fn opening_rejects_other_files_and_missing_paths() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("notes.txt"), "x").unwrap();
    let error = Workspace::open(&dir.path().join("notes.txt"))
        .err()
        .unwrap();
    assert_eq!(error.code, ErrorCode::Unsupported);
    assert_eq!(
        error.message,
        "Only markdown files are supported (.md, .markdown)."
    );
    let error = Workspace::open(&dir.path().join("missing")).err().unwrap();
    assert_eq!(error.code, ErrorCode::NotFound);
    assert!(
        error.message.starts_with("Path does not exist: "),
        "{}",
        error.message
    );
}

#[test]
fn any_folder_opens_even_an_empty_one() {
    let (_dir, workspace) = folder(&[]);
    assert_eq!(workspace.info().kind, WorkspaceKind::Folder);
    assert!(workspace.list().is_empty());
}

// Listing

#[test]
fn lists_only_markdown_files_folders_first() {
    let (_dir, workspace) = folder(&[
        ("b.md", b""),
        ("A.markdown", b""),
        ("notes.txt", b""),
        ("z/inner.MD", b""),
        ("a/deep/x.md", b""),
        ("a/y.md", b""),
        (".claude/agents.md", b""),
        (".github/README.md", b""),
    ]);
    assert_eq!(
        workspace.list(),
        [
            ".claude/agents.md",
            ".github/README.md",
            "a/deep/x.md",
            "a/y.md",
            "z/inner.MD",
            "A.markdown",
            "b.md",
        ]
    );
}

#[test]
fn listing_skips_tool_folders_and_cache_folders() {
    let mut files: Vec<(&str, &[u8])> = vec![("keep.md", b"")];
    for skipped in [
        ".git",
        ".hg",
        ".svn",
        "node_modules",
        ".venv",
        "venv",
        "__pycache__",
        ".cache",
        "sub/node_modules",
    ] {
        files.push((Box::leak(format!("{skipped}/x.md").into_boxed_str()), b""));
    }
    files.push((
        "build/CACHEDIR.TAG",
        b"Signature: 8a477f597d28d172789f06886806bc55",
    ));
    files.push(("build/out.md", b""));
    let (_dir, workspace) = folder(&files);
    assert_eq!(workspace.list(), ["keep.md"]);
}

#[cfg(unix)]
#[test]
fn listing_does_not_follow_symlinked_folders_or_escape_the_root() {
    use std::os::unix::fs::symlink;
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("secret.md"), "s").unwrap();
    let (dir, workspace) = folder(&[("docs/a.md", b"")]);
    symlink(outside.path(), dir.path().join("out")).unwrap();
    symlink(dir.path(), dir.path().join("docs/loop")).unwrap();
    symlink(outside.path().join("secret.md"), dir.path().join("leak.md")).unwrap();
    symlink(dir.path().join("docs/a.md"), dir.path().join("alias.md")).unwrap();
    assert_eq!(workspace.list(), ["docs/a.md", "alias.md"]);
}

#[cfg(unix)]
#[test]
fn listing_skips_unreadable_folders() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, workspace) = folder(&[("ok.md", b""), ("locked/hidden.md", b"")]);
    let locked = dir.path().join("locked");
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    let listed = workspace.list();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(listed, ["ok.md"]);
}

// Reading

#[test]
fn read_returns_the_exact_bytes_with_bom_and_crlf() {
    let bytes = "\u{feff}# Title\r\n\r\nline\r\n".as_bytes();
    let (_dir, workspace) = folder(&[("doc.md", bytes)]);
    let doc = workspace.read("doc.md").unwrap();
    assert_eq!(doc.text.as_bytes(), bytes);
    assert_eq!(doc.path, "doc.md");
    assert_eq!(doc.revision, revision(bytes));
    assert_eq!(doc.revision.len(), 16);
}

#[test]
fn read_refuses_invalid_utf8_large_files_and_non_markdown() {
    let (dir, workspace) = folder(&[("latin1.md", b"caf\xe9"), ("x.txt", b"x")]);
    assert_eq!(code(workspace.read("latin1.md")), ErrorCode::NotUtf8);
    assert_eq!(code(workspace.read("x.txt")), ErrorCode::InvalidPath);
    assert_eq!(code(workspace.read("missing.md")), ErrorCode::NotFound);
    let big = fs::File::create(dir.path().join("big.md")).unwrap();
    big.set_len(64 * 1024 * 1024 + 1).unwrap();
    assert_eq!(code(workspace.read("big.md")), ErrorCode::TooLarge);
}

// Writing

#[test]
fn write_round_trips_bytes_and_leaves_no_temporary_files() {
    let (dir, workspace) = folder(&[("doc.md", b"old\n")]);
    let base = workspace.read("doc.md").unwrap().revision;
    let text = "\u{feff}a\r\nb\r\nno newline at end";
    let new_revision = workspace.write("doc.md", text, Some(&base)).unwrap();
    assert_eq!(
        fs::read(dir.path().join("doc.md")).unwrap(),
        text.as_bytes()
    );
    assert_eq!(new_revision, revision(text.as_bytes()));
    assert_eq!(workspace.read("doc.md").unwrap().revision, new_revision);
    assert!(leftovers(dir.path()).is_empty());
}

#[test]
fn write_with_a_stale_revision_is_a_conflict_and_changes_nothing() {
    let (dir, workspace) = folder(&[("doc.md", b"v1")]);
    let base = workspace.read("doc.md").unwrap().revision;
    fs::write(dir.path().join("doc.md"), "changed elsewhere").unwrap();
    assert_eq!(
        code(workspace.write("doc.md", "mine", Some(&base))),
        ErrorCode::Conflict
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("doc.md")).unwrap(),
        "changed elsewhere"
    );
    assert!(leftovers(dir.path()).is_empty());
    workspace.write("doc.md", "mine", None).unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("doc.md")).unwrap(),
        "mine"
    );
}

#[test]
fn of_concurrent_writers_from_one_revision_exactly_one_wins() {
    let (dir, workspace) = folder(&[("doc.md", b"v1")]);
    let base = workspace.read("doc.md").unwrap().revision;
    let results: Vec<_> = std::thread::scope(|scope| {
        let writers: Vec<_> = (0..8)
            .map(|n| {
                let (workspace, base) = (&workspace, &base);
                scope.spawn(move || workspace.write("doc.md", &format!("writer {n}"), Some(base)))
            })
            .collect();
        writers.into_iter().map(|w| w.join().unwrap()).collect()
    });
    let winners: Vec<_> = results.iter().filter_map(|r| r.as_ref().ok()).collect();
    assert_eq!(winners.len(), 1, "{results:?}");
    assert!(
        results
            .iter()
            .filter_map(|r| r.as_ref().err())
            .all(|e| e.code == ErrorCode::Conflict)
    );
    let on_disk = fs::read(dir.path().join("doc.md")).unwrap();
    assert_eq!(&revision(&on_disk), winners[0]);
    assert!(leftovers(dir.path()).is_empty());
}

#[test]
fn write_to_a_deleted_file_with_a_base_revision_is_not_found() {
    let (dir, workspace) = folder(&[("doc.md", b"v1")]);
    let base = workspace.read("doc.md").unwrap().revision;
    fs::remove_file(dir.path().join("doc.md")).unwrap();
    assert_eq!(
        code(workspace.write("doc.md", "x", Some(&base))),
        ErrorCode::NotFound
    );
    assert!(!dir.path().join("doc.md").exists());
    workspace.write("doc.md", "x", None).unwrap();
    assert_eq!(fs::read_to_string(dir.path().join("doc.md")).unwrap(), "x");
}

#[cfg(unix)]
#[test]
fn write_keeps_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, workspace) = folder(&[("doc.md", b"v1")]);
    let path = dir.path().join("doc.md");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
    workspace.write("doc.md", "v2", None).unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o640
    );
}

#[cfg(unix)]
#[test]
fn write_follows_a_symlinked_file_inside_the_root() {
    use std::os::unix::fs::symlink;
    let (dir, workspace) = folder(&[("real/doc.md", b"v1")]);
    symlink(dir.path().join("real/doc.md"), dir.path().join("link.md")).unwrap();
    workspace.write("link.md", "v2", None).unwrap();
    assert!(
        fs::symlink_metadata(dir.path().join("link.md"))
            .unwrap()
            .is_symlink()
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("real/doc.md")).unwrap(),
        "v2"
    );
}

#[cfg(unix)]
#[test]
fn write_refuses_a_read_only_file_and_keeps_it() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, workspace) = folder(&[("doc.md", b"v1")]);
    let path = dir.path().join("doc.md");
    let base = workspace.read("doc.md").unwrap().revision;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
    let error = workspace.write("doc.md", "v2", Some(&base)).unwrap_err();
    assert_eq!(error.code, ErrorCode::Io);
    assert!(error.message.contains("read-only"), "{}", error.message);
    assert_eq!(fs::read_to_string(&path).unwrap(), "v1");
    assert!(leftovers(dir.path()).is_empty());
}

#[cfg(unix)]
#[test]
fn a_dangling_symlink_to_outside_is_replaced_not_followed() {
    use std::os::unix::fs::symlink;
    let outside = tempfile::tempdir().unwrap();
    let (dir, workspace) = folder(&[]);
    symlink(outside.path().join("ghost.md"), dir.path().join("ghost.md")).unwrap();
    assert_eq!(code(workspace.create("ghost.md", "x")), ErrorCode::Exists);
    workspace.write("ghost.md", "x", None).unwrap();
    assert!(!outside.path().join("ghost.md").exists());
    assert_eq!(
        fs::read_to_string(dir.path().join("ghost.md")).unwrap(),
        "x"
    );
}

// Confinement

#[test]
fn every_operation_rejects_paths_that_leave_the_workspace() {
    let (_dir, workspace) = folder(&[("doc.md", b"x")]);
    for bad in [
        "../x.md",
        "a/../../x.md",
        "/etc/x.md",
        "C:\\x.md",
        "\\\\server\\x.md",
        "con.md",
    ] {
        assert_eq!(code(workspace.read(bad)), ErrorCode::InvalidPath, "{bad}");
        assert_eq!(
            code(workspace.write(bad, "x", None)),
            ErrorCode::InvalidPath,
            "{bad}"
        );
        assert_eq!(
            code(workspace.create(bad, "x")),
            ErrorCode::InvalidPath,
            "{bad}"
        );
        assert_eq!(
            code(workspace.rename("doc.md", bad)),
            ErrorCode::InvalidPath,
            "{bad}"
        );
        assert_eq!(
            code(workspace.rename(bad, "y.md")),
            ErrorCode::InvalidPath,
            "{bad}"
        );
        assert_eq!(code(workspace.delete(bad)), ErrorCode::InvalidPath, "{bad}");
        assert_eq!(
            code(workspace.save_image(bad, "a.png", PNG)),
            ErrorCode::InvalidPath,
            "{bad}"
        );
    }
}

#[cfg(unix)]
#[test]
fn symlinks_cannot_be_used_to_escape() {
    use std::os::unix::fs::symlink;
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("secret.md"), "secret").unwrap();
    fs::write(outside.path().join("pic.png"), PNG).unwrap();
    let (dir, workspace) = folder(&[("doc.md", b"x")]);
    symlink(outside.path(), dir.path().join("out")).unwrap();
    symlink(outside.path().join("secret.md"), dir.path().join("leak.md")).unwrap();
    symlink(outside.path(), dir.path().join("images")).unwrap();

    assert_eq!(
        code(workspace.read("out/secret.md")),
        ErrorCode::InvalidPath
    );
    assert_eq!(code(workspace.read("leak.md")), ErrorCode::InvalidPath);
    assert_eq!(
        code(workspace.write("leak.md", "x", None)),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.write("out/new.md", "x", None)),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.create("out/new.md", "x")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.create("out/deeper/new.md", "x")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.rename("out/secret.md", "mine.md")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.rename("doc.md", "out/doc.md")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.delete("out/secret.md")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.save_image("doc.md", "a.png", PNG)),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.resolve_image("doc.md", "out/pic.png")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.resolve_image("doc.md", "images/pic.png")),
        ErrorCode::InvalidPath
    );

    assert_eq!(
        fs::read_to_string(outside.path().join("secret.md")).unwrap(),
        "secret"
    );
    let mut outside_names: Vec<_> = fs::read_dir(outside.path())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    outside_names.sort();
    assert_eq!(outside_names, ["pic.png", "secret.md"]);
}

// Create, rename, delete

#[test]
fn create_makes_parent_folders_and_never_overwrites() {
    let (dir, workspace) = folder(&[("notes.md", b"keep")]);
    let doc = workspace.create("deep/er/new.md", "# New\n").unwrap();
    assert_eq!(doc.path, "deep/er/new.md");
    assert_eq!(doc.revision, revision(b"# New\n"));
    assert_eq!(
        fs::read_to_string(dir.path().join("deep/er/new.md")).unwrap(),
        "# New\n"
    );
    assert_eq!(code(workspace.create("notes.md", "x")), ErrorCode::Exists);
    assert_eq!(
        fs::read_to_string(dir.path().join("notes.md")).unwrap(),
        "keep"
    );
    assert_eq!(code(workspace.create("notes", "x")), ErrorCode::InvalidPath);
    assert_eq!(code(workspace.create("", "x")), ErrorCode::InvalidPath);
    assert!(!dir.path().join("..md").exists());
    workspace.create("guide.markdown", "").unwrap();
}

#[test]
fn rename_moves_files_and_folders_and_keeps_markdown_extensions() {
    let (dir, workspace) = folder(&[("a.md", b"a"), ("docs/x.md", b"x"), ("other.md", b"o")]);
    workspace.rename("a.md", "b.markdown").unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("b.markdown")).unwrap(),
        "a"
    );
    workspace.rename("docs", "guides").unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("guides/x.md")).unwrap(),
        "x"
    );
    assert_eq!(
        code(workspace.rename("b.markdown", "b.txt")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.rename("b.markdown", "other.md")),
        ErrorCode::Exists
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("other.md")).unwrap(),
        "o"
    );
    assert_eq!(
        code(workspace.rename("missing.md", "z.md")),
        ErrorCode::NotFound
    );
    assert_eq!(
        code(workspace.rename("guides", "guides/inner")),
        ErrorCode::InvalidPath
    );
}

#[test]
fn case_only_rename_works() {
    let (dir, workspace) = folder(&[("Notes.md", b"n")]);
    workspace.rename("Notes.md", "notes.md").unwrap();
    let names: Vec<_> = fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, ["notes.md"]);
}

#[test]
fn delete_removes_markdown_files_only() {
    let (dir, workspace) = folder(&[("a.md", b""), ("data.txt", b""), ("docs/x.md", b"")]);
    workspace.delete("a.md").unwrap();
    assert!(!dir.path().join("a.md").exists());
    assert_eq!(code(workspace.delete("a.md")), ErrorCode::NotFound);
    assert_eq!(code(workspace.delete("data.txt")), ErrorCode::InvalidPath);
    assert_eq!(code(workspace.delete("docs")), ErrorCode::InvalidPath);
    assert!(dir.path().join("data.txt").exists());
}

#[test]
fn a_file_workspace_only_reaches_its_document() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("one.md"), "1").unwrap();
    fs::write(dir.path().join("two.md"), "2").unwrap();
    let workspace = Workspace::open(&dir.path().join("one.md")).unwrap();
    assert_eq!(workspace.read("one.md").unwrap().text, "1");
    assert_eq!(code(workspace.read("two.md")), ErrorCode::InvalidPath);
    assert_eq!(
        code(workspace.write("two.md", "x", None)),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.create("three.md", "x")),
        ErrorCode::Unsupported
    );
    assert_eq!(
        code(workspace.rename("one.md", "uno.md")),
        ErrorCode::Unsupported
    );
    assert_eq!(code(workspace.delete("one.md")), ErrorCode::Unsupported);
}

// Images

#[test]
fn saved_images_link_relative_to_the_document() {
    let (dir, workspace) = folder(&[("docs/guide/page.md", b"")]);
    let src = workspace
        .save_image("docs/guide/page.md", "Screen Shot.png", PNG)
        .unwrap();
    let name = src.strip_prefix("../../images/").expect(&src);
    assert!(
        name.starts_with("Screen-Shot-") && name.ends_with(".png"),
        "{name}"
    );
    assert_eq!(fs::read(dir.path().join("images").join(name)).unwrap(), PNG);

    let resolved = workspace.resolve_image("docs/guide/page.md", &src).unwrap();
    assert_eq!(fs::read(&resolved.path).unwrap(), PNG);
    assert_eq!(resolved.kind, ImageType::Png);
    let from_root = workspace.save_image("top.md", "x.png", PNG).unwrap();
    assert!(from_root.starts_with("images/x-"), "{from_root}");
}

#[test]
fn image_type_comes_from_the_content() {
    let (dir, workspace) = folder(&[]);
    let src = workspace
        .save_image("a.md", "photo.png", b"GIF89a\x01\0\x01\0")
        .unwrap();
    assert!(src.ends_with(".gif"), "{src}");
    assert_eq!(
        code(workspace.save_image("a.md", "evil.png", b"<html><script>alert(1)</script>")),
        ErrorCode::Unsupported
    );
    assert_eq!(
        code(workspace.save_image("a.md", "empty.png", b"")),
        ErrorCode::Unsupported
    );
    let mut huge = PNG.to_vec();
    huge.resize(10 * 1024 * 1024 + 1, 0);
    assert_eq!(
        code(workspace.save_image("a.md", "huge.png", &huge)),
        ErrorCode::TooLarge
    );
    assert_eq!(fs::read_dir(dir.path().join("images")).unwrap().count(), 1);
}

#[test]
fn resolve_image_serves_only_images_inside_the_workspace() {
    let (_dir, workspace) = folder(&[
        ("docs/a.md", b""),
        ("docs/pic one.png", PNG),
        ("img/b.svg", b"<svg/>"),
    ]);
    assert!(
        workspace
            .resolve_image("docs/a.md", "pic%20one.png")
            .is_ok()
    );
    assert!(
        workspace
            .resolve_image("docs/a.md", "./pic one.png")
            .is_ok()
    );
    assert_eq!(
        workspace
            .resolve_image("docs/a.md", "../img/b.svg")
            .unwrap()
            .kind,
        ImageType::Svg
    );
    assert_eq!(
        code(workspace.resolve_image("docs/a.md", "../../x.png")),
        ErrorCode::InvalidPath
    );
    assert_eq!(
        code(workspace.resolve_image("docs/a.md", "a.md")),
        ErrorCode::Unsupported
    );
    assert_eq!(
        code(workspace.resolve_image("docs/a.md", "missing.png")),
        ErrorCode::NotFound
    );
    assert_eq!(
        code(workspace.resolve_image("docs/a.md", "https://example.com/x.png")),
        ErrorCode::InvalidPath
    );
}

#[cfg(feature = "tiff")]
#[test]
fn pasted_tiff_is_stored_as_png() {
    let (dir, workspace) = folder(&[]);
    let mut tiff = b"II*\0".to_vec();
    tiff.extend(8u32.to_le_bytes());
    let entries: [(u16, u16, u32, u32); 8] = [
        (256, 3, 1, 1),
        (257, 3, 1, 1),
        (258, 3, 1, 8),
        (259, 3, 1, 1),
        (262, 3, 1, 1),
        (273, 4, 1, 110),
        (278, 3, 1, 1),
        (279, 4, 1, 1),
    ];
    tiff.extend((entries.len() as u16).to_le_bytes());
    for (tag, kind, count, value) in entries {
        tiff.extend(tag.to_le_bytes());
        tiff.extend(kind.to_le_bytes());
        tiff.extend(count.to_le_bytes());
        tiff.extend(value.to_le_bytes());
    }
    tiff.extend(0u32.to_le_bytes());
    tiff.push(200);
    let src = workspace
        .save_image("a.md", "Screenshot.tiff", &tiff)
        .unwrap();
    assert!(src.ends_with(".png"), "{src}");
    let stored = fs::read(dir.path().join(&src)).unwrap();
    assert_eq!(ImageType::sniff(&stored), Some(ImageType::Png));
}

// Serialisation

#[test]
fn errors_and_types_serialise_to_the_typescript_shapes() {
    let (_dir, workspace) = folder(&[]);
    let error = workspace.read("missing.md").unwrap_err();
    let json = serde_json::to_value(&error).unwrap();
    assert_eq!(json["code"], "not-found");
    assert!(json["message"].is_string());
    let info = serde_json::to_value(workspace.info()).unwrap();
    assert_eq!(info["kind"], "folder");
    assert!(info["file"].is_null());
    let event = markdown_os_core::WatchEvent::DocChanged {
        path: "a.md".into(),
    };
    assert_eq!(
        serde_json::to_string(&event).unwrap(),
        r#"{"type":"doc-changed","path":"a.md"}"#
    );
    assert_eq!(
        serde_json::to_string(&markdown_os_core::WatchEvent::FilesChanged).unwrap(),
        r#"{"type":"files-changed"}"#
    );
    let boot = markdown_os_core::Boot {
        workspace: workspace.info(),
        files: None,
        doc: None,
        app_version: "2.0.0".into(),
        os: markdown_os_core::Os::Macos,
    };
    let boot = serde_json::to_value(boot).unwrap();
    assert_eq!(boot["appVersion"], "2.0.0");
    assert_eq!(boot["os"], "macos");
    assert_eq!(
        serde_json::to_string(&ErrorCode::InvalidPath).unwrap(),
        r#""invalid-path""#
    );
}
