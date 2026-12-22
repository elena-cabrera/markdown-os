import { readFile } from "node:fs/promises";
import { installers, type Release } from "./releases.ts";

type Json = { [key: string]: unknown };

interface Results {
  meta?: {
    sources?: { label?: string; date?: string }[];
    machine?: { cpu?: string; cores?: number; memGB?: number; platform?: string; release?: string };
    browser?: string;
  };
  web?: Json;
  desktop?: Json;
}

export type Unit = "ms" | "bytes" | "MB";

export type Scope = "web" | "desktop";

export interface Comparison {
  scope: Scope;
  label: string;
  unit: Unit;
  before: number;
  after: number;
}

export interface Speed {
  beforeVersion: string;
  rows: Comparison[];
  /** What was measured and where, in one sentence per fact. */
  setup: string[];
}

function at(value: unknown, path: string[]): unknown {
  let node = value;
  for (const key of path) {
    if (!node || typeof node !== "object") return undefined;
    node = (node as Json)[key];
  }
  return node;
}

/** The desktop launch measurement: the run that does not open a document. */
function launch(results: Results): Json | undefined {
  const entries = Object.entries(results.desktop ?? {});
  return entries.find(([label, run]) => !label.includes("open") && at(run, ["warm"]))?.[1] as
    | Json
    | undefined;
}

interface Metric {
  scope: Scope;
  label: string;
  unit: Unit;
  read(results: Results): unknown;
}

const METRICS: Metric[] = [
  {
    scope: "web",
    label: "Open a 1 MB file",
    unit: "ms",
    read: (r) => at(r.web, ["open", "doc-1m.md", "inAppOpen", "openMs"]),
  },
  {
    scope: "web",
    label: "Open a 100 KB file",
    unit: "ms",
    read: (r) => at(r.web, ["open", "doc-100k.md", "inAppOpen", "openMs"]),
  },
  {
    scope: "web",
    label: "Key press to screen, 1 MB file",
    unit: "ms",
    read: (r) => at(r.web, ["typing", "doc-1m.md@middle", "latencyMs"]),
  },
  {
    scope: "web",
    label: "JavaScript loaded at start",
    unit: "bytes",
    read: (r) => at(r.web, ["bytesAtLoad", "js", "decoded"]),
  },
  {
    scope: "desktop",
    label: "Desktop app, launch to a usable window",
    unit: "ms",
    read: (r) => at(launch(r), ["warm", "readyMs"]),
  },
  {
    scope: "desktop",
    label: "Desktop app, memory after launch",
    unit: "MB",
    read: (r) => at(launch(r), ["warm", "totalFootprintMB"]),
  },
];

function macosVersion(darwin: string): string | null {
  const [major, minor] = darwin.split(".").map(Number);
  if (!major || major < 20) return null;
  // Darwin 20 to 24 were macOS 11 to 15; Darwin 25 is macOS 26.
  return `${major >= 25 ? major + 1 : major - 9}.${minor ?? 0}`;
}

function longDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function describe(results: Results, scopes: Set<Scope>): string[] {
  const machine = results.meta?.machine;
  const parts: string[] = [];
  if (machine?.cpu) {
    const os = machine.platform === "darwin" && machine.release && macosVersion(machine.release);
    const specs = [
      machine.cores && `${machine.cores} cores`,
      machine.memGB && `${machine.memGB} GB`,
      os && `macOS ${os}`,
    ].filter(Boolean);
    parts.push(`One ${machine.cpu} Mac (${specs.join(", ")}).`);
  }
  const chromium = /chromium (\d+)/i.exec(results.meta?.browser ?? "")?.[1];
  if (chromium) parts.push(`Web rows: the editor in headless Chromium ${chromium}.`);
  if (scopes.has("desktop")) parts.push("Desktop rows: the macOS app, launched warm.");
  const dates = (results.meta?.sources ?? []).map((source) => source.date).filter(Boolean);
  const last = dates.sort().at(-1);
  if (last) parts.push(`Medians of repeated runs, measured on ${longDate(last)}.`);
  return parts;
}

/** Rows that both result files measured, or null when they share none. */
export function compare(before: Results, after: Results): Speed | null {
  const rows = METRICS.flatMap(({ scope, label, unit, read }) => {
    const old = read(before);
    const now = read(after);
    if (typeof old !== "number" || typeof now !== "number" || old <= 0 || now <= 0) return [];
    return [{ scope, label, unit, before: old, after: now }];
  });
  if (rows.length === 0) return null;
  const labels = (before.meta?.sources ?? []).map((source) => source.label ?? "");
  const beforeVersion = labels.map((label) => /\d+\.\d+\.\d+/.exec(label)?.[0]).find(Boolean);
  const scopes = new Set(rows.map((row) => row.scope));
  return { beforeVersion: beforeVersion ?? "1", rows, setup: describe(after, scopes) };
}

function diskImageSize(releases: Release[], version: string): number | undefined {
  const release = releases.find((entry) => entry.version === version);
  return release && installers(release).find((installer) => installer.os === "mac")?.asset.size;
}

/** Adds the size of the macOS download once both versions are published with one. */
export function withDownloadSize(speed: Speed, releases: Release[], version: string): Speed {
  const before = diskImageSize(releases, speed.beforeVersion);
  const after = diskImageSize(releases, version);
  if (!before || !after) return speed;
  return {
    ...speed,
    rows: [
      ...speed.rows,
      { scope: "desktop", label: "Desktop app, macOS download", unit: "bytes", before, after },
    ],
    setup: [...speed.setup, "Download sizes are those of the disk images on GitHub."],
  };
}

async function readResults(url: URL): Promise<Results | null> {
  try {
    return JSON.parse(await readFile(url, "utf8")) as Results;
  } catch {
    return null;
  }
}

export async function loadSpeed(releases: Release[], version: string): Promise<Speed | null> {
  const dir = new URL("../../../bench/results/", import.meta.url);
  const [before, after] = await Promise.all([
    readResults(new URL("v1.json", dir)),
    readResults(new URL("v2.json", dir)),
  ]);
  const speed = before && after ? compare(before, after) : null;
  return speed && withDownloadSize(speed, releases, version);
}

export function formatValue(value: number, unit: Unit): string {
  if (unit === "MB") return `${Math.round(value)} MB`;
  if (unit === "bytes") {
    return value >= 1e6 ? `${(value / 1e6).toFixed(1)} MB` : `${Math.round(value / 1e3)} KB`;
  }
  if (value >= 1000) return `${(value / 1000).toFixed(1)} s`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
}
