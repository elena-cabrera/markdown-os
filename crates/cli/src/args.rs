//! The command line: `markdown-os [open <path> | web | example [output]] [options]`.

use std::ffi::OsString;
use std::path::PathBuf;

use lexopt::{Arg, Parser, ValueExt};

pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const DEFAULT_PORT: u16 = 8000;

pub const USAGE: &str = "\
Open and edit markdown files in a local browser UI.

Usage:
  markdown-os                        Open the current folder
  markdown-os open <path> [options]  Open a markdown file or a folder
  markdown-os web [options]          Open the editor that keeps files in the browser
  markdown-os example [output] [--open] [--force]
                                     Write a showcase of what the editor supports
                                     (default output: example.md)

Options:
  --host <host>   Interface to listen on [default: 127.0.0.1]
  --port <port>   First port to try; the next free one is used [default: 8000]
  --open          example: open the file in the editor afterwards
  -f, --force     example: overwrite an existing file without asking
  -V, --version   Print the version
  -h, --help      Print this help";

#[derive(Debug, PartialEq, Eq)]
pub enum Command {
    Open {
        path: PathBuf,
        server: ServerArgs,
    },
    Web {
        server: ServerArgs,
    },
    Example {
        output: PathBuf,
        open: bool,
        force: bool,
    },
    Help,
    Version,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ServerArgs {
    pub host: String,
    pub port: u16,
}

impl Default for ServerArgs {
    fn default() -> Self {
        Self {
            host: DEFAULT_HOST.to_owned(),
            port: DEFAULT_PORT,
        }
    }
}

pub fn parse(args: impl IntoIterator<Item = OsString>) -> Result<Command, String> {
    parse_args(args).map_err(|error| error.to_string())
}

fn parse_args(args: impl IntoIterator<Item = OsString>) -> Result<Command, lexopt::Error> {
    let mut parser = Parser::from_args(args);
    let subcommand = match parser.next()? {
        None => {
            return Ok(Command::Open {
                path: PathBuf::from("."),
                server: ServerArgs::default(),
            });
        }
        Some(Arg::Short('h') | Arg::Long("help")) => return Ok(Command::Help),
        Some(Arg::Short('V') | Arg::Long("version")) => return Ok(Command::Version),
        Some(Arg::Value(value)) => value.string()?,
        Some(arg) => return Err(arg.unexpected()),
    };
    match subcommand.as_str() {
        "open" => {
            let mut path = None;
            let Some(server) = server_args(&mut parser, |value| {
                if path.is_some() {
                    return Err(lexopt::Error::from("open takes one path"));
                }
                path = Some(PathBuf::from(value));
                Ok(())
            })?
            else {
                return Ok(Command::Help);
            };
            let path = path.ok_or("open needs a path to a markdown file or a folder")?;
            Ok(Command::Open { path, server })
        }
        "web" => {
            let server = server_args(&mut parser, |value| Err(Arg::Value(value).unexpected()))?;
            Ok(server.map_or(Command::Help, |server| Command::Web { server }))
        }
        "example" => example_args(&mut parser),
        other => Err(format!("unknown command '{other}'").into()),
    }
}

/// `--host` and `--port`; positional values go to `on_value`. `None` when help was asked for.
fn server_args(
    parser: &mut Parser,
    mut on_value: impl FnMut(OsString) -> Result<(), lexopt::Error>,
) -> Result<Option<ServerArgs>, lexopt::Error> {
    let mut server = ServerArgs::default();
    while let Some(arg) = parser.next()? {
        match arg {
            Arg::Short('h') | Arg::Long("help") => return Ok(None),
            Arg::Long("host") => server.host = parser.value()?.string()?,
            Arg::Long("port") => server.port = parser.value()?.parse()?,
            Arg::Value(value) => on_value(value)?,
            other => return Err(other.unexpected()),
        }
    }
    Ok(Some(server))
}

fn example_args(parser: &mut Parser) -> Result<Command, lexopt::Error> {
    let mut output = None;
    let mut open = false;
    let mut force = false;
    while let Some(arg) = parser.next()? {
        match arg {
            Arg::Short('h') | Arg::Long("help") => return Ok(Command::Help),
            Arg::Long("open") => open = true,
            Arg::Short('f') | Arg::Long("force") => force = true,
            Arg::Value(value) if output.is_none() => output = Some(PathBuf::from(value)),
            other => return Err(other.unexpected()),
        }
    }
    Ok(Command::Example {
        output: output.unwrap_or_else(|| PathBuf::from("example.md")),
        open,
        force,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_str(args: &[&str]) -> Result<Command, String> {
        parse(args.iter().map(OsString::from))
    }

    #[test]
    fn no_arguments_opens_the_current_folder() {
        assert_eq!(
            parse_str(&[]),
            Ok(Command::Open {
                path: ".".into(),
                server: ServerArgs::default()
            })
        );
    }

    #[test]
    fn open_takes_a_path_host_and_port_in_any_order() {
        assert_eq!(
            parse_str(&["open", "--port", "9000", "notes.md", "--host=0.0.0.0"]),
            Ok(Command::Open {
                path: "notes.md".into(),
                server: ServerArgs {
                    host: "0.0.0.0".into(),
                    port: 9000
                }
            })
        );
        assert!(parse_str(&["open"]).is_err());
        assert!(parse_str(&["open", "a.md", "b.md"]).is_err());
        assert!(parse_str(&["open", "a.md", "--port", "x"]).is_err());
    }

    #[test]
    fn web_and_example() {
        assert_eq!(
            parse_str(&["web", "--port", "8100"]),
            Ok(Command::Web {
                server: ServerArgs {
                    host: DEFAULT_HOST.into(),
                    port: 8100
                }
            })
        );
        assert!(parse_str(&["web", "extra"]).is_err());
        assert_eq!(
            parse_str(&["example"]),
            Ok(Command::Example {
                output: "example.md".into(),
                open: false,
                force: false
            })
        );
        assert_eq!(
            parse_str(&["example", "out", "-f", "--open"]),
            Ok(Command::Example {
                output: "out".into(),
                open: true,
                force: true
            })
        );
    }

    #[test]
    fn version_help_and_unknown_commands() {
        assert_eq!(parse_str(&["--version"]), Ok(Command::Version));
        assert_eq!(parse_str(&["-h"]), Ok(Command::Help));
        for args in [
            &["open", "--help"][..],
            &["open", "notes", "-h"],
            &["web", "--help"],
            &["example", "--help"],
        ] {
            assert_eq!(parse_str(args), Ok(Command::Help), "{args:?}");
        }
        assert!(parse_str(&["serve"]).is_err());
        assert!(parse_str(&["--bogus"]).is_err());
    }
}
