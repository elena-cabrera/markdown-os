/**
 * `node scripts/update-rehearsal.ts <dir>` runs the release's signing step (update-manifest.ts)
 * on the packages in <dir> with a throwaway key, so every pull request exercises it. The key
 * only lives in a temporary folder; the app's own public key plays no part.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TAURI_CLI, writeManifest } from "./update-manifest.ts";
import { currentVersion } from "./versions.ts";

export interface Key {
  privateKey: string;
  publicKey: string;
}

/** A new key pair without a password, the way the real one was made. */
export function throwawayKey(): Key {
  const dir = mkdtempSync(join(tmpdir(), "markdown-os-key-"));
  try {
    const file = join(dir, "key");
    execFileSync(
      process.execPath,
      [TAURI_CLI, "signer", "generate", "--ci", "-p", "", "-w", file],
      { stdio: "ignore" },
    );
    return {
      privateKey: readFileSync(file, "utf8"),
      publicKey: readFileSync(`${file}.pub`, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Usage: node scripts/update-rehearsal.ts <dir>");
    process.exit(1);
  }
  const key = throwawayKey();
  process.env.TAURI_SIGNING_PRIVATE_KEY = key.privateKey;
  const manifest = writeManifest(dir, currentVersion(), key.publicKey);
  console.log(
    JSON.stringify({ ...manifest, notes: `(${manifest.notes.length} characters)` }, null, 2),
  );
}
