#!/usr/bin/env node
// Merge raw bench outputs into one file of medians, the shape kept in results/v1.json and v2.json.
// Usage: node medians.mjs --out results/v2.json raw-web-10k-100k.json raw-web-1m.json [desktop.json ...]
// Web results merge by section and fixture (WebKit runs under "webkit"); desktop-bench results
// are keyed by their label.
import { readFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const outAt = argv.indexOf("--out");
if (outAt === -1 || argv.length < 3) {
  console.error("usage: node medians.mjs --out <file> <raw result>...");
  process.exit(2);
}
const out = argv[outAt + 1];
const inputs = argv.filter((_, i) => i !== outAt && i !== outAt + 1);

// Summaries ({ n, median, ... }) become their median; per-run arrays are dropped.
function medians(value) {
  if (Array.isArray(value)) return undefined;
  if (value === null || typeof value !== "object") return value;
  if ("median" in value) return value.median;
  if ("n" in value) return null;
  const entries = Object.entries(value)
    .filter(([key]) => key !== "description")
    .map(([key, v]) => [key, medians(v)])
    .filter(([, v]) => v !== undefined);
  return Object.fromEntries(entries);
}

const merged = { meta: { sources: [] }, web: {}, desktop: {} };
for (const file of inputs) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const { meta } = raw;
  merged.meta.sources.push({
    tool: meta.tool,
    label: meta.adapter ?? meta.label,
    date: meta.date,
    params: meta.params,
  });
  merged.meta.machine ??= meta.machine;
  if (meta.tool === "desktop-bench.mjs") {
    merged.desktop[meta.label] = medians(raw.summary);
    continue;
  }
  // WebKit runs (no CPU throttling, no heap) are kept apart from the Chromium ones in "web".
  const webkit = meta.browser?.startsWith("webkit");
  if (webkit) merged.webkit ??= { browser: meta.browser };
  else merged.meta.browser ??= meta.browser;
  const web = webkit ? merged.webkit : merged.web;
  for (const section of ["open", "typing", "scroll"]) {
    if (raw[section]) web[section] = { ...web[section], ...medians(raw[section]) };
  }
  if (raw.load) {
    web.load = medians(raw.load.summary);
    web.bytesAtLoad = raw.load.bytesByKind;
    web.jsUsedAtLoadPct = raw.load.jsCoverageAtShellLoad?.usedPct;
  }
}
writeFileSync(out, `${JSON.stringify(merged, null, 2)}\n`);
console.error("wrote", out);
