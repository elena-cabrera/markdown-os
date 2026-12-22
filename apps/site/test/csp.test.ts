import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inlineScriptHashes, missingHashes, sitePolicy } from "../src/csp.ts";

const hash = (body: string) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`;

test("inline scripts are hashed; external scripts and JSON-LD are not", () => {
  const page = `<script>boot()</script><script defer src="/a.js"></script><script type="application/ld+json">{"a":1}</script><script type="module">go()</script>`;
  assert.deepEqual(inlineScriptHashes(page), [hash("boot()"), hash("go()")]);
});

test("a changed inline script is reported until its hash is in script-src", () => {
  const policy = `default-src 'self'; script-src 'self' ${hash("boot()")}; style-src 'self'`;
  assert.deepEqual(missingHashes(policy, { "index.html": "<script>boot()</script>" }), []);
  assert.deepEqual(missingHashes(policy, { "app/index.html": "<script>boot(1)</script>" }), [
    `${hash("boot(1)")} (inline script in app/index.html)`,
  ]);
});

test("vercel.json sends a policy without unsafe-inline or unsafe-eval scripts", () => {
  const config = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8"));
  const scriptSrc = sitePolicy(config)
    .split(";")
    .find((directive) => directive.trim().startsWith("script-src"));
  assert.ok(scriptSrc);
  assert.doesNotMatch(scriptSrc, /unsafe-(inline|eval)/);
});
