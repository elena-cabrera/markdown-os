/**
 * `node scripts/update-manifest.ts <dir> <version>` signs the update packages in <dir> for the
 * desktop app's updater, checks every signature against the public key the app ships with
 * (`plugins.updater.pubkey` in tauri.conf.json) and writes <dir>/latest.json.
 *
 * The private key comes from TAURI_SIGNING_PRIVATE_KEY, without a password. Installed copies
 * accept only packages signed with the key they ship with, so a key that does not match, or a
 * signature the updater would refuse, stops the release here, before anything is published.
 */
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, type KeyObject, verify } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { releaseNotes } from "./release-notes.ts";
import { ROOT } from "./versions.ts";

export const TAURI_CLI = join(ROOT, "apps/desktop/node_modules/@tauri-apps/cli/tauri.js");
const CONFIG = join(ROOT, "apps/desktop/src-tauri/tauri.conf.json");
const DOWNLOADS = "https://github.com/elena-cabrera/markdown-os/releases/download";

/** Updater platforms and the package each installs. Both kinds of Mac take the universal app. */
export const PACKAGES = {
  "darwin-aarch64": "markdown-os-macos-universal.app.tar.gz",
  "darwin-x86_64": "markdown-os-macos-universal.app.tar.gz",
  "windows-x86_64": "markdown-os-windows-x64-setup.exe",
} as const;

type Platform = keyof typeof PACKAGES;

export interface Manifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<Platform, { signature: string; url: string }>;
}

interface PublicKey {
  id: Buffer;
  key: KeyObject;
}

const TRUSTED_COMMENT = "trusted comment: ";

/** The lines of a minisign file, which Tauri wraps in base64. */
function minisignLines(wrapped: string): string[] {
  return Buffer.from(wrapped.trim(), "base64").toString("utf8").split("\n");
}

/** Minisign prints a key id as a little-endian number. */
const keyIdText = (id: Buffer) => Buffer.from(id).reverse().toString("hex").toUpperCase();

function parsePublicKey(wrapped: string): PublicKey {
  const bytes = Buffer.from(minisignLines(wrapped)[1] ?? "", "base64");
  if (bytes.length !== 42 || bytes.toString("latin1", 0, 2) !== "Ed") {
    throw new Error("The updater public key is not a minisign Ed25519 key");
  }
  const x = bytes.subarray(10).toString("base64url");
  return {
    id: bytes.subarray(2, 10),
    key: createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }),
  };
}

/**
 * Checks a signature as the updater does with `requireSignedVersion`: a prehashed Ed25519
 * signature (BLAKE2b-512 of the file) by this key, a global signature over the trusted comment,
 * and `version:<version>` in that comment. Throws on the first thing that fails.
 */
export function verifySignature(
  file: Buffer,
  signature: string,
  publicKey: string,
  version: string,
): void {
  const trusted = parsePublicKey(publicKey);
  const [, signatureLine, commentLine, globalLine] = minisignLines(signature);
  const bytes = Buffer.from(signatureLine ?? "", "base64");
  if (bytes.length !== 74 || !commentLine?.startsWith(TRUSTED_COMMENT) || !globalLine) {
    throw new Error("Not a minisign signature");
  }
  const algorithm = bytes.toString("latin1", 0, 2);
  if (algorithm !== "ED") {
    throw new Error(`Signature algorithm "${algorithm}": only prehashed ("ED") is accepted`);
  }
  const id = bytes.subarray(2, 10);
  if (!id.equals(trusted.id)) {
    throw new Error(
      `Signed with key ${keyIdText(id)}, but the app trusts ${keyIdText(trusted.id)}`,
    );
  }
  const ed25519 = bytes.subarray(10);
  const digest = createHash("blake2b512").update(file).digest();
  if (!verify(null, digest, trusted.key, ed25519)) {
    throw new Error("The signature does not match the file");
  }
  const comment = commentLine.slice(TRUSTED_COMMENT.length);
  const global = Buffer.from(globalLine, "base64");
  if (!verify(null, Buffer.concat([ed25519, Buffer.from(comment)]), trusted.key, global)) {
    throw new Error("The trusted comment is not signed");
  }
  const signed = comment
    .split("\t")
    .find((field) => field.startsWith("version:"))
    ?.slice("version:".length);
  if (signed !== version) {
    throw new Error(`Signed for version ${signed ?? "(none)"}, not ${version}`);
  }
}

/** Signs with the Tauri CLI, which reads the key from TAURI_SIGNING_PRIVATE_KEY. */
function sign(file: string, version: string): string {
  execFileSync(process.execPath, [TAURI_CLI, "signer", "sign", "--app-version", version, file], {
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const signature = readFileSync(`${file}.sig`, "utf8").trim();
  rmSync(`${file}.sig`);
  return signature;
}

/** The public key the desktop app ships with. */
export function shippedPublicKey(): string {
  const config = JSON.parse(readFileSync(CONFIG, "utf8")) as {
    plugins?: { updater?: { pubkey?: string } };
  };
  const pubkey = config.plugins?.updater?.pubkey;
  if (!pubkey) throw new Error("tauri.conf.json has no plugins.updater.pubkey");
  return pubkey;
}

export function writeManifest(dir: string, version: string, publicKey: string): Manifest {
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY) {
    throw new Error("TAURI_SIGNING_PRIVATE_KEY is not set: the update packages cannot be signed");
  }
  const signatures = new Map<string, string>();
  for (const name of new Set(Object.values(PACKAGES))) {
    const file = join(dir, name);
    const signature = sign(file, version);
    try {
      verifySignature(readFileSync(file), signature, publicKey, version);
    } catch (error) {
      throw new Error(`${name}: ${(error as Error).message}`);
    }
    signatures.set(name, signature);
  }
  const platform = (name: string) => ({
    signature: signatures.get(name) ?? "",
    url: `${DOWNLOADS}/v${version}/${name}`,
  });
  const manifest: Manifest = {
    version,
    notes: releaseNotes(version),
    pub_date: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    platforms: {
      "darwin-aarch64": platform(PACKAGES["darwin-aarch64"]),
      "darwin-x86_64": platform(PACKAGES["darwin-x86_64"]),
      "windows-x86_64": platform(PACKAGES["windows-x86_64"]),
    },
  };
  writeFileSync(join(dir, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (import.meta.main) {
  const [dir, version] = process.argv.slice(2);
  if (!dir || !version) {
    console.error("Usage: node scripts/update-manifest.ts <dir> <version>");
    process.exit(1);
  }
  try {
    const manifest = writeManifest(dir, version.replace(/^v/, ""), shippedPublicKey());
    console.log(`latest.json: ${manifest.version}, ${Object.keys(manifest.platforms).join(", ")}`);
  } catch (error) {
    console.error(`::error::${(error as Error).message}`);
    process.exit(1);
  }
}
