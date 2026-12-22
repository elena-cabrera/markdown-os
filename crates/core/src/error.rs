use std::fmt;
use std::io;

use serde::Serialize;

/// Mirrors `PlatformErrorCode` in `packages/app/src/platform/types.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorCode {
    NotFound,
    Exists,
    Conflict,
    InvalidPath,
    NotUtf8,
    TooLarge,
    Unsupported,
    Io,
}

/// Serialises to `{ "code": "...", "message": "..." }`, the shape of `PlatformError`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Error {
    pub code: ErrorCode,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn invalid_path(path: &str, reason: &str) -> Self {
        Self::new(
            ErrorCode::InvalidPath,
            format!("Invalid path \"{path}\": {reason}."),
        )
    }

    pub fn not_found(path: &str) -> Self {
        Self::new(ErrorCode::NotFound, format!("File not found: {path}"))
    }

    /// Wraps an I/O failure on `path`, keeping the codes the UI reacts to.
    pub fn io(path: &str, error: &io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => Self::not_found(path),
            io::ErrorKind::AlreadyExists => {
                Self::new(ErrorCode::Exists, format!("Already exists: {path}"))
            }
            _ => Self::new(ErrorCode::Io, format!("{path}: {error}")),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}
