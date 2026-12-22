//! Types that cross into the UI. Each one serialises exactly to its namesake in
//! `packages/app/src/platform/types.ts`.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum WorkspaceKind {
    Empty,
    File,
    Folder,
    Browser,
}

/// `Workspace` in TypeScript.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct WorkspaceInfo {
    pub kind: WorkspaceKind,
    pub location: Option<String>,
    pub file: Option<String>,
}

impl WorkspaceInfo {
    pub fn browser() -> Self {
        Self {
            kind: WorkspaceKind::Browser,
            location: None,
            file: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Doc {
    pub path: String,
    pub text: String,
    pub revision: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Os {
    Macos,
    Windows,
    Linux,
    Other,
}

impl Os {
    pub fn current() -> Self {
        match std::env::consts::OS {
            "macos" => Self::Macos,
            "windows" => Self::Windows,
            "linux" => Self::Linux,
            _ => Self::Other,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Boot {
    pub workspace: WorkspaceInfo,
    pub files: Option<Vec<String>>,
    pub doc: Option<Doc>,
    pub app_version: String,
    pub os: Os,
}

/// The file-system subset of `PlatformEvent`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum WatchEvent {
    /// A document the app has read or written changed on disk, and not through `write`.
    DocChanged { path: String },
    /// A document the app has read or written is gone.
    DocRemoved { path: String },
    /// Another program changed the case of a document's name (`Notes.md` to `notes.md`).
    DocRenamed { from: String, to: String },
    /// Markdown files were added, removed or renamed.
    FilesChanged,
}
