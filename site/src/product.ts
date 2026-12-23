import { readFileSync } from "node:fs";

const rootPackage = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export const VERSION = rootPackage.version;
export const SITE_URL = "https://markdown-os.elenacabrera.xyz";
export const REPO = "elena-cabrera/markdown-os";
export const REPO_URL = `https://github.com/${REPO}`;
export const LICENSE_URL = `${REPO_URL}/blob/master/LICENSE`;
export const PYPI_URL = "https://pypi.org/project/markdown-os/";
export const WEB_APP_PATH = "/app/";

export type Os = "mac" | "windows";

/** Version-less asset names, so `releases/latest/download/<name>` always points at the newest build. */
export const STABLE_ASSET: Record<Os, string> = {
  mac: "markdown-os-macos-universal.dmg",
  windows: "markdown-os-windows-x64-setup.exe",
};
