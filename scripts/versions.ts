/**
 * The files that carry the release version. The desktop app and the Python package read theirs
 * from the Cargo workspace, and the site from the root package.json, so these are all of them.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "..");

interface VersionSlot {
  /** Repository-relative path. */
  file: string;
  /** What the version belongs to, when the file holds several. */
  label?: string;
  /** Matches the text before the version as group 1 and the version as group 2. */
  pattern: RegExp;
}

const JSON_VERSION = /^(\s*"version":\s*")([^"]*)/m;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function read(file: string): string {
  return readFileSync(join(ROOT, file), "utf8");
}

function packageJsons(): string[] {
  const nested = ["packages", "apps"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${dir}/${entry.name}/package.json`)
      .filter((file) => existsSync(join(ROOT, file))),
  );
  return ["package.json", "site/package.json", ...nested];
}

/** Names of the Cargo workspace members, whose entries in Cargo.lock carry the version too. */
function cargoMembers(): string[] {
  const members = /^members = \[([^\]]*)\]/m.exec(read("Cargo.toml"))?.[1] ?? "";
  return [...members.matchAll(/"([^"]+)"/g)].map(([, dir]) => {
    const name = /^name = "([^"]+)"/m.exec(read(`${dir}/Cargo.toml`))?.[1];
    if (!name) throw new Error(`${dir}/Cargo.toml has no package name`);
    return name;
  });
}

function slots(): VersionSlot[] {
  return [
    ...packageJsons().map((file) => ({ file, pattern: JSON_VERSION })),
    { file: "Cargo.toml", pattern: /^(\[workspace\.package\]\nversion = ")([^"]*)/m },
    ...cargoMembers().map((name) => ({
      file: "Cargo.lock",
      label: `Cargo.lock (${name})`,
      pattern: new RegExp(`^(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = ")([^"]*)`, "m"),
    })),
  ];
}

interface FoundVersion {
  file: string;
  version: string | undefined;
}

function findVersions(): FoundVersion[] {
  return slots().map(({ file, label, pattern }) => ({
    file: label ?? file,
    version: pattern.exec(read(file))?.[2],
  }));
}

/** The one version every file agrees on, or an error that lists the files that disagree. */
export function currentVersion(): string {
  const found = findVersions();
  const versions = new Set(found.map(({ version }) => version));
  const [only] = versions;
  if (versions.size !== 1 || only === undefined) {
    const lines = found.map(({ file, version }) => `  ${file}: ${version ?? "no version"}`);
    throw new Error(`The version differs between files:\n${lines.join("\n")}`);
  }
  return only;
}

export function setVersion(version: string): string[] {
  if (!SEMVER.test(version)) throw new Error(`Not a version: ${version}`);
  const changed = new Set<string>();
  for (const { file, pattern } of slots()) {
    const text = read(file);
    if (!pattern.test(text)) throw new Error(`No version found in ${file}`);
    const next = text.replace(pattern, `$1${version}`);
    if (next !== text) {
      writeFileSync(join(ROOT, file), next);
      changed.add(file);
    }
  }
  return [...changed];
}
