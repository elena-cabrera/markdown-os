import { createHash } from "node:crypto";
import type { Plugin } from "vite";

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;

/** CSP source expressions (`'sha256-…'`) for every inline script in `html`. */
export function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(INLINE_SCRIPT)]
    .map((match) => match[1] ?? "")
    .filter((body) => body.trim() !== "")
    .map((body) => `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
}

/**
 * Writes `csp-hashes.json` next to index.html with the hashes of its inline scripts, so the
 * desktop and CLI shells can allow exactly the boot script in their Content-Security-Policy.
 */
export function inlineScriptHashesPlugin(): Plugin {
  return {
    name: "markdown-os:inline-script-hashes",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const page = bundle["index.html"];
      if (page?.type !== "asset") return;
      this.emitFile({
        type: "asset",
        fileName: "csp-hashes.json",
        source: `${JSON.stringify({ "script-src": inlineScriptHashes(String(page.source)) }, null, 2)}\n`,
      });
    },
  };
}
