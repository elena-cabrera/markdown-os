use std::process::ExitCode;

use markdown_os::args::{self, USAGE};
use markdown_os::commands;

fn main() -> ExitCode {
    match args::parse(std::env::args_os().skip(1)) {
        Ok(command) => commands::run(command),
        Err(message) => {
            eprintln!("Error: {message}\n\n{USAGE}");
            ExitCode::from(2)
        }
    }
}
