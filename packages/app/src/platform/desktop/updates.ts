/**
 * Asks GitHub for the latest release, at most once every ten minutes. Never throws: no network, a
 * rate limit or an odd answer all mean "no update", and are not remembered.
 */
import { readPref, writePref } from "../../lib/prefs.ts";

const LATEST_RELEASE = "https://api.github.com/repos/elena-cabrera/markdown-os/releases/latest";
const CHECK_KEY = "markdown-os-update-check";
/** Only spares GitHub the restarts in a row: a release must show at the next start. */
const FRESH_MS = 10 * 60 * 1000;

export interface Update {
  version: string;
  url: string;
}

interface LastCheck {
  at: number;
  latest: Update | null;
}

export async function checkForUpdate(
  current: string,
  fetchLatest: () => Promise<Update | null> = fetchLatestRelease,
  now = Date.now(),
): Promise<Update | null> {
  let latest: Update | null;
  const last = lastCheck();
  if (last && now - last.at < FRESH_MS && now >= last.at) {
    latest = last.latest;
  } else {
    latest = await fetchLatest().catch(() => null);
    if (latest) writePref(CHECK_KEY, JSON.stringify({ at: now, latest } satisfies LastCheck));
  }
  return latest && isNewer(latest.version, current) ? latest : null;
}

async function fetchLatestRelease(): Promise<Update | null> {
  const response = await fetch(LATEST_RELEASE, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) return null;
  const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown };
  if (typeof release.tag_name !== "string" || typeof release.html_url !== "string") return null;
  if (!release.html_url.startsWith("https://github.com/")) return null;
  return { version: release.tag_name.replace(/^v/, ""), url: release.html_url };
}

function lastCheck(): LastCheck | null {
  try {
    const value = JSON.parse(readPref(CHECK_KEY) ?? "null") as LastCheck | null;
    return typeof value?.at === "number" ? value : null;
  } catch {
    return null;
  }
}

/** Compares `major.minor.patch`; anything after a `-` or `+` is ignored. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parts(candidate);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

function parts(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return match ? match.slice(1).map(Number) : null;
}
