import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  type Manifest,
  PACKAGES,
  shippedPublicKey,
  verifySignature,
  writeManifest,
} from "./update-manifest.ts";
import { type Key, throwawayKey } from "./update-rehearsal.ts";
import { currentVersion } from "./versions.ts";

const version = currentVersion();
const dir = mkdtempSync(join(tmpdir(), "markdown-os-update-test-"));
let key: Key;
let other: Key;
let manifest: Manifest;

before(() => {
  key = throwawayKey();
  other = throwawayKey();
  for (const name of new Set(Object.values(PACKAGES))) writeFileSync(join(dir, name), name);
  process.env.TAURI_SIGNING_PRIVATE_KEY = key.privateKey;
  manifest = writeManifest(dir, version, key.publicKey);
});

after(() => {
  delete process.env.TAURI_SIGNING_PRIVATE_KEY;
  rmSync(dir, { recursive: true, force: true });
});

const mac = () => manifest.platforms["darwin-aarch64"];
const macPackage = () => readFileSync(join(dir, PACKAGES["darwin-aarch64"]));

test("latest.json has the updater's shape, with URLs pinned to the version", () => {
  const written = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8")) as Manifest;
  assert.deepEqual(written, manifest);
  assert.deepEqual(Object.keys(manifest), ["version", "notes", "pub_date", "platforms"]);
  assert.equal(manifest.version, version);
  assert.match(manifest.notes, /\S/);
  assert.match(manifest.pub_date, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const download = `https://github.com/elena-cabrera/markdown-os/releases/download/v${version}`;
  assert.deepEqual(
    Object.fromEntries(Object.entries(manifest.platforms).map(([name, { url }]) => [name, url])),
    {
      "darwin-aarch64": `${download}/markdown-os-macos-universal.app.tar.gz`,
      "darwin-x86_64": `${download}/markdown-os-macos-universal.app.tar.gz`,
      "windows-x86_64": `${download}/markdown-os-windows-x64-setup.exe`,
    },
  );
  for (const entry of Object.values(manifest.platforms)) {
    assert.deepEqual(Object.keys(entry), ["signature", "url"]);
  }
  assert.ok(!existsSync(join(dir, `${PACKAGES["darwin-aarch64"]}.sig`)));
});

test("each signature passes with the key that made it", () => {
  for (const [platform, name] of Object.entries(PACKAGES)) {
    const { signature } = manifest.platforms[platform as keyof typeof PACKAGES];
    verifySignature(readFileSync(join(dir, name)), signature, key.publicKey, version);
  }
});

test("another key fails", () => {
  assert.throws(
    () => verifySignature(macPackage(), mac().signature, other.publicKey, version),
    /Signed with key [0-9A-F]{16}, but the app trusts [0-9A-F]{16}/,
  );
});

test("a changed file fails", () => {
  assert.throws(
    () => verifySignature(Buffer.from("changed"), mac().signature, key.publicKey, version),
    /does not match the file/,
  );
});

test("another version fails", () => {
  assert.throws(
    () => verifySignature(macPackage(), mac().signature, key.publicKey, "99.0.0"),
    new RegExp(`Signed for version ${version}, not 99\\.0\\.0`),
  );
});

test("a trusted comment changed after signing fails", () => {
  const lines = Buffer.from(mac().signature, "base64").toString("utf8").split("\n");
  lines[2] = lines[2]?.replace(`version:${version}`, "version:99.0.0") ?? "";
  const forged = Buffer.from(lines.join("\n")).toString("base64");
  assert.throws(
    () => verifySignature(macPackage(), forged, key.publicKey, "99.0.0"),
    /trusted comment is not signed/,
  );
});

/** A minisign key and signature made here, to try what the Tauri CLI never produces. */
function handMade(algorithm: "ED" | "Ed", file: Buffer) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x ?? "", "base64url");
  const id = Buffer.from("0123456789abcdef", "hex");
  const wrap = (lines: string[]) => Buffer.from(`${lines.join("\n")}\n`).toString("base64");
  const signed = algorithm === "ED" ? createHash("blake2b512").update(file).digest() : file;
  const ed25519 = sign(null, signed, privateKey);
  const comment = `timestamp:1700000000\tfile:app.tar.gz\tversion:${version}`;
  const global = sign(null, Buffer.concat([ed25519, Buffer.from(comment)]), privateKey);
  return {
    publicKey: wrap([
      "untrusted comment: minisign public key",
      Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64"),
    ]),
    signature: wrap([
      "untrusted comment: signature",
      Buffer.concat([Buffer.from(algorithm), id, ed25519]).toString("base64"),
      `trusted comment: ${comment}`,
      global.toString("base64"),
    ]),
  };
}

test("a legacy signature of the whole file fails, though it is otherwise valid", () => {
  const file = Buffer.from("package");
  const prehashed = handMade("ED", file);
  verifySignature(file, prehashed.signature, prehashed.publicKey, version);
  const legacy = handMade("Ed", file);
  assert.throws(
    () => verifySignature(file, legacy.signature, legacy.publicKey, version),
    /only prehashed \("ED"\) is accepted/,
  );
});

test("a key that does not match the app's public key stops before latest.json", () => {
  const stopped = mkdtempSync(join(tmpdir(), "markdown-os-update-test-"));
  try {
    for (const name of new Set(Object.values(PACKAGES))) writeFileSync(join(stopped, name), name);
    assert.throws(
      () => writeManifest(stopped, version, other.publicKey),
      /^Error: markdown-os-macos-universal\.app\.tar\.gz: Signed with key/,
    );
    assert.ok(!existsSync(join(stopped, "latest.json")));
  } finally {
    rmSync(stopped, { recursive: true, force: true });
  }
});

test("without TAURI_SIGNING_PRIVATE_KEY nothing is signed", () => {
  delete process.env.TAURI_SIGNING_PRIVATE_KEY;
  try {
    assert.throws(() => writeManifest(dir, version, key.publicKey), /TAURI_SIGNING_PRIVATE_KEY/);
  } finally {
    process.env.TAURI_SIGNING_PRIVATE_KEY = key.privateKey;
  }
});

test("the app's public key rejects a throwaway key", () => {
  assert.throws(
    () => verifySignature(macPackage(), mac().signature, shippedPublicKey(), version),
    /but the app trusts [0-9A-F]{16}/,
  );
});
