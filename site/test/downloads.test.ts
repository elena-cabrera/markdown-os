import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { downloads } from "../src/pages/downloads.ts";
import { type Release, SNAPSHOT } from "../src/releases.ts";

const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Release[];
const site = {
  url: (file: string) => `/assets/${file}`,
  css: "",
  codeFontCss: "",
  preload: [],
  detectOs: "",
  images: {},
};

test("every release lists the installers it has", () => {
  const page = downloads(site, snapshot);
  for (const release of snapshot) assert.ok(page.includes(`>v${release.version}</a>`));
  assert.match(page, /href="[^"]*v1\.3\.0\/markdown-os-desktop-1\.3\.0-macos\.dmg"/);
  assert.match(page, /href="[^"]*v1\.2\.0\/markdown-os-desktop-1\.2\.0-windows-setup\.exe"/);
});

test("the updater's assets are not listed", () => {
  const assets = [
    "SHA256SUMS",
    "latest.json",
    "markdown-os-macos-universal.app.tar.gz",
    "markdown-os-macos-universal.dmg",
    "markdown-os-windows-x64-setup.exe",
  ].map((name) => ({ name, size: 1, sha256: null, url: `https://example.test/${name}` }));
  const latest = { version: "2.0.0", date: "2026-12-23", url: "https://example.test", assets };
  const page = downloads(site, [latest, ...snapshot]);
  assert.doesNotMatch(page, /latest\.json|\.app\.tar\.gz/);
  assert.match(page, /markdown-os-macos-universal\.dmg/);
});
