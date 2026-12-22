//! Workspace-relative paths. Everything that comes from the UI goes through [`RelPath::parse`],
//! and the listing hides names that it would reject, so every listed path can be opened.

use std::path::{Path, PathBuf};

use crate::error::{Error, Result};

const MARKDOWN_EXTENSIONS: [&str; 2] = ["md", "markdown"];

/// Device names that Windows resolves anywhere, with or without an extension.
const RESERVED_NAMES: [&str; 30] = [
    "con", "prn", "aux", "nul", "conin$", "conout$", "com1", "com2", "com3", "com4", "com5",
    "com6", "com7", "com8", "com9", "com¹", "com²", "com³", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5",
    "lpt6", "lpt7", "lpt8", "lpt9", "lpt¹", "lpt²", "lpt³",
];

/// A normalised relative path: `/` separators, no empty, `.` or `..` components.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct RelPath(String);

impl RelPath {
    pub fn parse(input: &str) -> Result<Self> {
        if input.starts_with(['/', '\\']) {
            return Err(Error::invalid_path(input, "absolute paths are not allowed"));
        }
        let mut parts = Vec::new();
        for part in input.split(['/', '\\']) {
            match part {
                "" | "." => {}
                ".." => return Err(Error::invalid_path(input, "it leaves the workspace")),
                _ => {
                    if let Err(reason) = check_name(part) {
                        return Err(Error::invalid_path(input, reason));
                    }
                    parts.push(part);
                }
            }
        }
        if parts.is_empty() {
            return Err(Error::invalid_path(input, "the path is empty"));
        }
        Ok(Self(parts.join("/")))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn name(&self) -> &str {
        self.0.rsplit('/').next().unwrap_or(&self.0)
    }

    /// The folder part, without a trailing slash; empty at the root.
    pub fn parent(&self) -> &str {
        self.0.rsplit_once('/').map_or("", |(parent, _)| parent)
    }

    pub fn is_markdown(&self) -> bool {
        is_markdown_name(self.name())
    }

    pub fn to_path(&self, root: &Path) -> PathBuf {
        let mut path = root.to_path_buf();
        path.extend(self.0.split('/'));
        path
    }
}

/// Why `name` cannot be one path component, if it cannot.
pub(crate) fn check_name(name: &str) -> std::result::Result<(), &'static str> {
    if name.chars().any(|c| c.is_control()) {
        return Err("it contains control characters");
    }
    if name.contains(':') {
        return Err("names cannot contain ':'");
    }
    if name.ends_with(['.', ' ']) {
        return Err("names cannot end with a dot or a space");
    }
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    if RESERVED_NAMES
        .iter()
        .any(|reserved| stem.eq_ignore_ascii_case(reserved))
    {
        return Err("the name is reserved on Windows");
    }
    Ok(())
}

pub(crate) fn is_markdown_name(name: &str) -> bool {
    extension(name).is_some_and(|ext| {
        MARKDOWN_EXTENSIONS
            .iter()
            .any(|md| ext.eq_ignore_ascii_case(md))
    })
}

pub(crate) fn extension(name: &str) -> Option<&str> {
    name.rsplit_once('.')
        .and_then(|(stem, ext)| (!stem.is_empty()).then_some(ext))
}

/// A path as people read it: without the `\\?\` prefix that `canonicalize` adds on Windows.
pub(crate) fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => rest.to_owned(),
        Some(rest) => match rest.strip_prefix("UNC\\") {
            Some(share) => format!(r"\\{share}"),
            None => text.into_owned(),
        },
        None => text.into_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;

    fn rejects(input: &str) {
        let error = RelPath::parse(input).expect_err(input);
        assert_eq!(error.code, ErrorCode::InvalidPath, "{input}");
    }

    #[test]
    fn normalises_separators_and_dots() {
        assert_eq!(RelPath::parse("a\\b/./c.md").unwrap().as_str(), "a/b/c.md");
        assert_eq!(RelPath::parse("a//b.md").unwrap().as_str(), "a/b.md");
    }

    #[test]
    fn rejects_paths_that_leave_the_workspace() {
        for input in [
            "../x.md",
            "a/../../x.md",
            "a/..",
            "..\\x.md",
            "/etc/passwd",
            "\\x.md",
        ] {
            rejects(input);
        }
    }

    #[test]
    fn rejects_windows_specific_forms() {
        for input in [
            "C:\\x.md",
            "C:x.md",
            "\\\\server\\share\\x.md",
            "//server/share/x.md",
            "a.md:stream",
            "con.md",
            "docs/LPT1",
            "Aux.txt.md",
            "COM¹.md",
            "lpt³",
            "CONIN$.md",
            "conout$",
            "trailing.",
            "space ",
        ] {
            rejects(input);
        }
    }

    #[test]
    fn rejects_empty_and_control_characters() {
        for input in ["", ".", "./", "a\0b.md", "a\nb.md"] {
            rejects(input);
        }
    }

    #[test]
    fn markdown_extension_is_case_insensitive() {
        assert!(is_markdown_name("a.MD"));
        assert!(is_markdown_name("a.Markdown"));
        assert!(!is_markdown_name("a.mdx"));
        assert!(!is_markdown_name(".md"));
        assert!(!is_markdown_name("md"));
    }

    #[test]
    fn parent_and_name() {
        let path = RelPath::parse("docs/sub/a.md").unwrap();
        assert_eq!(path.parent(), "docs/sub");
        assert_eq!(path.name(), "a.md");
        assert_eq!(RelPath::parse("a.md").unwrap().parent(), "");
    }

    #[test]
    fn display_path_strips_verbatim_prefixes() {
        assert_eq!(display_path(Path::new(r"\\?\C:\docs")), r"C:\docs");
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\server\share")),
            r"\\server\share"
        );
        assert_eq!(display_path(Path::new("/tmp/docs")), "/tmp/docs");
    }
}
