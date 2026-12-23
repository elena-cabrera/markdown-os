import { readFile } from "node:fs/promises";
import { type Os, REPO, STABLE_ASSET } from "./product.ts";

export interface Asset {
  name: string;
  size: number;
  /** Hex digest, when GitHub has computed one. */
  sha256: string | null;
  url: string;
}

export interface Release {
  version: string;
  date: string;
  url: string;
  assets: Asset[];
}

export interface Installer {
  os: Os;
  kind: "dmg" | "exe" | "zip";
  asset: Asset;
}

interface GitHubRelease {
  tag_name: string;
  published_at: string | null;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; size: number; digest?: string | null; browser_download_url: string }[];
}

export const SNAPSHOT = new URL("../data/releases.json", import.meta.url);

/** The installers in a release, at most one per OS: a setup program wins over a zip. */
export function installers(release: Release): Installer[] {
  const found: Installer[] = [];
  for (const asset of release.assets) {
    const name = asset.name.toLowerCase();
    if (name.endsWith(".dmg")) found.push({ os: "mac", kind: "dmg", asset });
    else if (name.endsWith(".exe")) found.push({ os: "windows", kind: "exe", asset });
    else if (name.endsWith(".zip") && name.includes("windows")) {
      found.push({ os: "windows", kind: "zip", asset });
    }
  }
  const rank = { dmg: 0, exe: 0, zip: 1 };
  return (["mac", "windows"] as const).flatMap((os) => {
    const best = found.filter((item) => item.os === os).sort((a, b) => rank[a.kind] - rank[b.kind]);
    return best.slice(0, 1);
  });
}

export function fromGitHub(list: GitHubRelease[]): Release[] {
  return list
    .filter((release) => !release.draft && !release.prerelease && release.published_at)
    .map((release) => ({
      version: release.tag_name.replace(/^v/, ""),
      date: (release.published_at ?? "").slice(0, 10),
      url: release.html_url,
      assets: release.assets.map((asset) => ({
        name: asset.name,
        size: asset.size,
        sha256: asset.digest?.startsWith("sha256:") ? asset.digest.slice(7) : null,
        url: asset.browser_download_url,
      })),
    }))
    .filter((release) => installers(release).length > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export async function fetchFromGitHub(token = process.env.GITHUB_TOKEN): Promise<Release[]> {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, {
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const releases = fromGitHub((await response.json()) as GitHubRelease[]);
  if (releases.length === 0) throw new Error("GitHub listed no release with an installer");
  return releases;
}

/** Releases from the GitHub API, or from the committed snapshot when the API is unavailable. */
export async function loadReleases(): Promise<Release[]> {
  try {
    return await fetchFromGitHub();
  } catch (error) {
    console.warn(`Releases: using data/releases.json (${(error as Error).message})`);
    return JSON.parse(await readFile(SNAPSHOT, "utf8")) as Release[];
  }
}

export interface Download {
  os: Os;
  href: string;
}

/**
 * Landing page buttons. A published `version` offers exactly its installers, through the stable
 * `/download/<os>` redirects when the asset has its version-less name. A version that is not
 * published yet offers both redirects, which start working when its release goes out.
 */
export function landingDownloads(releases: Release[], version: string): Download[] {
  const current = releases.find((release) => release.version === version);
  if (!current) {
    console.warn(`Releases: ${version} is not published; download buttons wait for it`);
    return (["mac", "windows"] as const).map((os) => ({ os, href: `/download/${os}` }));
  }
  return installers(current).map(({ os, asset }) => ({
    os,
    href: asset.name === STABLE_ASSET[os] ? `/download/${os}` : asset.url,
  }));
}
