//! Embeds the editor built by `pnpm build:cli` (packages/app/dist/cli). Text files are stored
//! gzip-compressed. Without a build the binary still compiles and explains how to get one.

use std::env;
use std::fmt::Write as _;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use flate2::Compression;
use flate2::write::GzEncoder;

const COMPRESSIBLE: [&str; 11] = [
    "html",
    "js",
    "mjs",
    "css",
    "svg",
    "json",
    "txt",
    "xml",
    "webmanifest",
    "wasm",
    "ico",
];

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let dist = manifest_dir.join("../../packages/app/dist/cli");
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    println!("cargo::rerun-if-changed={}", dist.display());

    let mut files = Vec::new();
    if dist.is_dir() {
        collect(&dist, "", &mut files);
    }
    files.sort();

    let mut code = String::new();
    let index = dist.join("index.html");
    if index.is_file() {
        writeln!(
            code,
            "pub static INDEX_HTML: Option<&str> = Some(include_str!({index:?}));"
        )
        .unwrap();
    } else {
        code.push_str("pub static INDEX_HTML: Option<&str> = None;\n");
    }
    code.push_str("pub static ASSETS: &[Asset] = &[\n");
    for (number, rel) in files.iter().filter(|rel| *rel != "index.html").enumerate() {
        let source = dist.join(rel);
        let bytes = fs::read(&source).expect("read asset");
        let compressed = is_compressible(rel).then(|| gzip(&bytes));
        let (body, gzip) = match compressed {
            Some(gz) if gz.len() * 10 < bytes.len() * 9 => {
                let path = out_dir.join(format!("asset-{number}.gz"));
                fs::write(&path, gz).expect("write compressed asset");
                (path, true)
            }
            _ => (source, false),
        };
        writeln!(
            code,
            "    Asset {{ path: {:?}, body: include_bytes!({body:?}), gzip: {gzip} }},",
            format!("/{rel}")
        )
        .unwrap();
    }
    code.push_str("];\n");
    fs::write(out_dir.join("assets.rs"), code).expect("write assets.rs");
}

fn collect(dir: &Path, prefix: &str, files: &mut Vec<String>) {
    for entry in fs::read_dir(dir).expect("read dist") {
        let entry = entry.expect("read dist entry");
        let name = entry.file_name().into_string().expect("UTF-8 asset name");
        let rel = format!("{prefix}{name}");
        if entry.file_type().expect("file type").is_dir() {
            collect(&entry.path(), &format!("{rel}/"), files);
        } else {
            files.push(rel);
        }
    }
}

fn is_compressible(rel: &str) -> bool {
    rel.rsplit_once('.')
        .is_some_and(|(_, ext)| COMPRESSIBLE.contains(&ext))
}

fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(bytes).expect("gzip");
    encoder.finish().expect("gzip")
}
