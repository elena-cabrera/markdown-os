import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, formatValue, withDownloadSize } from "../src/bench.ts";
import type { Release } from "../src/releases.ts";

const web = (openMs: number) => ({ open: { "doc-1m.md": { inAppOpen: { openMs } } } });
const desktop = (readyMs: number) => ({ "app-1.0": { warm: { readyMs, totalFootprintMB: 400 } } });

test("only metrics present in both files become rows", () => {
  const speed = compare(
    { meta: { sources: [{ label: "v1-1.3.0" }] }, web: web(44_947), desktop: desktop(5560) },
    { web: web(177.4) },
  );
  assert.deepEqual(
    speed?.rows.map((row) => [row.label, row.before, row.after]),
    [["Open a 1 MB file", 44_947, 177.4]],
  );
  assert.equal(speed?.beforeVersion, "1.3.0");
});

test("desktop rows appear once both versions measured the app", () => {
  const speed = compare(
    { web: web(100), desktop: desktop(5560) },
    {
      web: web(50),
      desktop: {
        packaging: { macosUniversalDmgMB: 7.4 },
        "app-open-doc-100k": { warm: { readyMs: 1 } },
        ...desktop(400),
      },
    },
  );
  assert.deepEqual(
    speed?.rows.map((row) => [row.label, row.after]),
    [
      ["Open a 1 MB file", 50],
      ["Desktop app, launch to a usable window", 400],
      ["Desktop app, memory after launch", 400],
    ],
  );
  assert.ok(speed?.setup.some((line) => line.startsWith("Desktop rows")));
});

const dmg = (version: string, size: number): Release => ({
  version,
  date: "2027-01-01",
  url: "https://example.test",
  assets: [{ name: "a.dmg", size, sha256: null, url: "https://example.test/a.dmg" }],
});

test("the macOS download size is compared once both versions are published", () => {
  const speed = compare(
    { meta: { sources: [{ label: "v1-1.3.0" }] }, web: web(100) },
    { web: web(50) },
  );
  assert.ok(speed);
  assert.equal(withDownloadSize(speed, [dmg("1.3.0", 128_498_177)], "2.0.0"), speed);
  const row = withDownloadSize(
    speed,
    [dmg("2.0.0", 7_430_000), dmg("1.3.0", 128_498_177)],
    "2.0.0",
  ).rows.at(-1);
  assert.deepEqual(row && [formatValue(row.before, row.unit), formatValue(row.after, row.unit)], [
    "128.5 MB",
    "7.4 MB",
  ]);
});

test("no shared measurement means no speed section", () => {
  assert.equal(compare({ web: web(100) }, { desktop: desktop(400) }), null);
});

test("the setup names the machine and the date", () => {
  const speed = compare(
    { web: web(100) },
    {
      web: web(50),
      meta: {
        machine: { cpu: "Apple M5", cores: 10, memGB: 16, platform: "darwin", release: "25.5.0" },
        browser: "chromium 161.0.8219.4 (Playwright, headless new mode)",
        sources: [{ date: "2026-12-22T10:00:00Z" }],
      },
    },
  );
  assert.deepEqual(speed?.setup, [
    "One Apple M5 Mac (10 cores, 16 GB, macOS 26.5).",
    "Web rows: the editor in headless Chromium 161.",
    "Medians of repeated runs, measured on 22 December 2026.",
  ]);
});

test("values read the way people say them", () => {
  assert.equal(formatValue(44_947, "ms"), "44.9 s");
  assert.equal(formatValue(177.4, "ms"), "177 ms");
  assert.equal(formatValue(3.55, "ms"), "3.5 ms");
  assert.equal(formatValue(5_086_583, "bytes"), "5.1 MB");
  assert.equal(formatValue(560_873, "bytes"), "561 KB");
});
