import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  fromGitHub,
  installers,
  landingDownloads,
  type Release,
  SNAPSHOT,
} from "../src/releases.ts";

const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Release[];

function release(version: string, names: string[]): Release {
  return {
    version,
    date: "2027-01-10",
    url: `https://github.com/elena-cabrera/markdown-os/releases/tag/v${version}`,
    assets: names.map((name) => ({
      name,
      size: 9_000_000,
      sha256: null,
      url: `https://example.test/${name}`,
    })),
  };
}

test("1.3.0 has no Windows installer, so none is offered", () => {
  const v130 = snapshot.find((entry) => entry.version === "1.3.0");
  assert.ok(v130);
  assert.deepEqual(
    installers(v130).map((installer) => installer.os),
    ["mac"],
  );
});

test("old releases with a Windows zip list it as the Windows download", () => {
  const v072 = snapshot.find((entry) => entry.version === "0.7.2");
  assert.ok(v072);
  assert.deepEqual(
    installers(v072).map(({ os, kind }) => `${os}:${kind}`),
    ["mac:dmg", "windows:zip"],
  );
});

test("a published release with stable asset names uses the /download redirects", () => {
  const current = release("2.0.0", [
    "markdown-os-macos-universal.dmg",
    "markdown-os-windows-x64-setup.exe",
    "SHA256SUMS",
  ]);
  assert.deepEqual(landingDownloads([current, ...snapshot], "2.0.0"), [
    { os: "mac", href: "/download/mac" },
    { os: "windows", href: "/download/windows" },
  ]);
});

test("the updater's assets are not offered as installers", () => {
  const current = release("2.0.0", [
    "SHA256SUMS",
    "latest.json",
    "markdown-os-macos-universal.app.tar.gz",
    "markdown-os-macos-universal.dmg",
    "markdown-os-windows-x64-setup.exe",
  ]);
  assert.deepEqual(
    installers(current).map(({ os, asset }) => `${os}:${asset.name}`),
    ["mac:markdown-os-macos-universal.dmg", "windows:markdown-os-windows-x64-setup.exe"],
  );
});

test("a published release missing an installer offers only what it has", () => {
  const current = release("2.0.0", ["markdown-os-macos-universal.dmg"]);
  assert.deepEqual(landingDownloads([current], "2.0.0"), [{ os: "mac", href: "/download/mac" }]);
});

test("an installer with a versioned name is linked directly", () => {
  assert.deepEqual(landingDownloads(snapshot, "1.3.0"), [
    {
      os: "mac",
      href: "https://github.com/elena-cabrera/markdown-os/releases/download/v1.3.0/markdown-os-desktop-1.3.0-macos.dmg",
    },
  ]);
});

test("GitHub data: drafts, prereleases and releases without installers are left out", () => {
  const asset = (name: string) => ({
    name,
    size: 1,
    digest: "sha256:abc",
    browser_download_url: `https://example.test/${name}`,
  });
  const base = { html_url: "https://example.test", published_at: "2027-01-01T00:00:00Z" };
  const releases = fromGitHub([
    { ...base, tag_name: "v3.0.0", draft: true, prerelease: false, assets: [asset("a.dmg")] },
    { ...base, tag_name: "v2.1.0-rc.1", draft: false, prerelease: true, assets: [asset("a.dmg")] },
    { ...base, tag_name: "v0.1.4", draft: false, prerelease: false, assets: [] },
    { ...base, tag_name: "v2.0.0", draft: false, prerelease: false, assets: [asset("a.dmg")] },
  ]);
  assert.deepEqual(
    releases.map((entry) => [entry.version, entry.assets[0]?.sha256]),
    [["2.0.0", "abc"]],
  );
});
