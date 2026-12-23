//! What each command does. Messages and exit codes follow the v1 command.

use std::fs;
use std::io::{self, BufRead, Write};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use markdown_os_core::{Workspace, WorkspaceKind};

use crate::args::{Command, ServerArgs, USAGE};
use crate::launch;
use crate::server::{Options, Server, Target};

/// The showcase written by `markdown-os example`.
pub const EXAMPLE: &str = include_str!("../example.md");

const USAGE_ERROR: u8 = 2;

pub fn run(command: Command) -> ExitCode {
    match command {
        Command::Open { path, server } => open(&path, server),
        Command::Web { server } => web(server),
        Command::Example {
            output,
            open: open_after,
            force,
        } => example(&output, open_after, force),
        Command::Help => {
            println!("{USAGE}");
            ExitCode::SUCCESS
        }
        Command::Version => {
            println!("markdown-os {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
    }
}

fn open(path: &Path, server: ServerArgs) -> ExitCode {
    let workspace = match Workspace::open(path) {
        Ok(workspace) => workspace,
        Err(error) => {
            eprintln!("Error: {error}");
            return ExitCode::from(USAGE_ERROR);
        }
    };
    let info = workspace.info();
    let label = if info.kind == WorkspaceKind::File {
        "file"
    } else {
        "folder"
    };
    let location = info.location.unwrap_or_default();
    if !is_loopback(&server.host) {
        println!(
            "WARNING: Binding to a non-loopback address. Anyone on the network who gets the link can read and change these files."
        );
    }
    serve(Target::Workspace(workspace), server, |url| {
        println!("Opening {label} {location} at {url}");
    })
}

fn web(server: ServerArgs) -> ExitCode {
    serve(Target::Browser, server, |url| {
        println!("Opening web editor at {url}")
    })
}

fn serve(target: Target, args: ServerArgs, announce: impl FnOnce(&str)) -> ExitCode {
    let options = Options {
        target,
        host: args.host.clone(),
        port: args.port,
    };
    let server = match Server::start(options) {
        Ok(server) => server,
        Err(error) => {
            eprintln!(
                "Error: cannot listen on {}:{}: {error}",
                args.host, args.port
            );
            return ExitCode::FAILURE;
        }
    };
    let url = server.sign_in_url();
    announce(&url);
    if let Err(error) = launch::open_url(&url) {
        eprintln!("Could not open a browser ({error}). Open the address above.");
    }
    match server.wait() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn is_loopback(host: &str) -> bool {
    host.eq_ignore_ascii_case("localhost")
        || host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

fn example(output: &Path, open_after: bool, force: bool) -> ExitCode {
    let target = example_path(output);
    let shown = target.display();
    if target.exists() && !force && !confirm(&format!("File {shown} already exists. Overwrite?")) {
        println!("Cancelled.");
        return ExitCode::SUCCESS;
    }
    let written = target
        .parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::write(&target, EXAMPLE));
    if let Err(error) = written {
        eprintln!("Failed to create example file: {error}");
        return ExitCode::FAILURE;
    }
    println!("Created example file: {shown}");
    println!("Next step:");
    println!("  markdown-os open {shown}");
    if !open_after {
        return ExitCode::SUCCESS;
    }
    println!("Opening in editor...");
    open(&target, ServerArgs::default())
}

/// A folder gets `example.md` inside it.
fn example_path(output: &Path) -> PathBuf {
    let path = if output.is_dir() {
        output.join("example.md")
    } else {
        output.to_path_buf()
    };
    std::path::absolute(&path).unwrap_or(path)
}

/// Asks a yes/no question on the terminal. Anything but yes, including end of input, is no.
fn confirm(question: &str) -> bool {
    print!("{question} [y/N]: ");
    let _ = io::stdout().flush();
    let mut answer = String::new();
    if io::stdin().lock().read_line(&mut answer).is_err() {
        return false;
    }
    matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes")
}
