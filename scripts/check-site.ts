/**
 * Checks the built site in apps/site/dist (run `pnpm build:web` first):
 * - the web app's entry, the JavaScript and CSS its index.html loads, stays within budget;
 * - the landing's first view (HTML, preloaded fonts, eager image) stays within budget;
 * - every same-site link, source and CSS url() resolves, the way vercel.json serves the site.
 * Budgets are bytes on disk and gzip -9 bytes, never timings, so any machine gets the same result.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { ROOT } from "./versions.ts";

const DIST = join(ROOT, "apps/site/dist");
const KIB = 1024;
const BUDGETS = {
  /** Script parsed before the editor can start: the v2 plan's "< 500 KB at start". */
  appEntryJs: 500 * KIB,
  appEntryGzip: 200 * KIB,
  landingFirstView: 150 * KIB,
};
/** Served by Vercel itself, not by the build. */
const PLATFORM_PATHS = ["/_vercel/"];

const fileOf = (url: string) => join(DIST, decodeURIComponent(url));
const gzipSize = (url: string) => gzipSync(readFileSync(fileOf(url)), { level: 9 }).length;
const kib = (bytes: number) => `${(bytes / KIB).toFixed(1)} KiB`;
const isPlatform = (path: string) => PLATFORM_PATHS.some((prefix) => path.startsWith(prefix));
const isSameSite = (url: string) =>
  url !== "" && !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("//");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function tags(html: string, tag: string): string[] {
  return html.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) ?? [];
}

function attribute(element: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`, "i").exec(element)?.[1];
}

function captures(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? "");
}

function checkBudget(label: string, bytes: number, limit: number, problems: string[]): void {
  console.log(`${label}: ${kib(bytes)} (budget ${kib(limit)})`);
  if (bytes > limit) problems.push(`${label} is ${kib(bytes)}, over its budget of ${kib(limit)}`);
}

function checkAppEntry(problems: string[]): void {
  const html = readFileSync(join(DIST, "app/index.html"), "utf8");
  const scripts = tags(html, "script").flatMap((script) => attribute(script, "src") ?? []);
  const styles = tags(html, "link")
    .filter((link) => attribute(link, "rel") === "stylesheet")
    .flatMap((link) => attribute(link, "href") ?? []);
  const entry = [...scripts, ...styles].filter((url) => url.startsWith("/app/"));
  const js = entry.filter((url) => url.endsWith(".js"));
  if (js.length === 0) problems.push("app/index.html loads no script from /app/");
  const jsBytes = js.reduce((sum, url) => sum + statSync(fileOf(url)).size, 0);
  const gzipBytes = entry.reduce((sum, url) => sum + gzipSize(url), 0);
  checkBudget("Web app entry JavaScript", jsBytes, BUDGETS.appEntryJs, problems);
  checkBudget("Web app entry JavaScript and CSS, gzip", gzipBytes, BUDGETS.appEntryGzip, problems);
}

function checkLanding(problems: string[]): void {
  const html = readFileSync(join(DIST, "index.html"), "utf8");
  const preloaded = tags(html, "link")
    .filter((link) => /^(preload|stylesheet)$/.test(attribute(link, "rel") ?? ""))
    .flatMap((link) => attribute(link, "href") ?? []);
  const scripts = tags(html, "script").flatMap((script) => attribute(script, "src") ?? []);
  const eagerImages = tags(html, "img")
    .filter((img) => attribute(img, "loading") !== "lazy")
    .flatMap((img) => attribute(img, "src") ?? []);
  const resources = [...preloaded, ...scripts, ...eagerImages].filter(
    (url) => isSameSite(url) && !isPlatform(url),
  );
  const bytes = resources.reduce((sum, url) => sum + gzipSize(url), gzipSize("/index.html"));
  checkBudget("Landing first view, gzip", bytes, BUDGETS.landingFirstView, problems);
}

/** Same-site URLs in an HTML page (attributes and inline CSS) or a style sheet. */
function urlsIn(text: string, isCss: boolean): string[] {
  const css = captures(text, /url\(\s*["']?([^"')]+)["']?\s*\)/g);
  if (isCss) return css.filter(isSameSite);
  const attributes = captures(text, /\s(?:href|src)="([^"]*)"/gi);
  const srcsets = captures(text, /\ssrcset="([^"]*)"/gi).flatMap((srcset) =>
    srcset.split(",").map((candidate) => candidate.trim().split(/\s+/)[0] ?? ""),
  );
  return [...attributes, ...srcsets, ...css].filter(isSameSite);
}

/** The file Vercel serves for a path with `cleanUrls` on, if any. */
function served(path: string): string | undefined {
  const candidates = path.endsWith("/")
    ? [`${path}index.html`]
    : [path, `${path}.html`, `${path}/index.html`];
  return candidates.map(fileOf).find((file) => existsSync(file) && statSync(file).isFile());
}

function checkLinks(problems: string[]): number {
  const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as {
    redirects?: { source: string }[];
  };
  const redirects = new Set(vercel.redirects?.map((redirect) => redirect.source));
  let count = 0;
  for (const file of walk(DIST).filter((path) => /\.(html|css)$/.test(path))) {
    const page = `/${relative(DIST, file).split(sep).join("/")}`;
    for (const url of urlsIn(readFileSync(file, "utf8"), file.endsWith(".css"))) {
      count++;
      const [beforeHash = "", fragment] = url.split("#");
      const pathPart = beforeHash.split("?")[0] ?? "";
      const path = pathPart === "" ? page : posix.resolve(posix.dirname(page), pathPart);
      if (isPlatform(path) || redirects.has(path)) continue;
      const target = served(path);
      if (!target) {
        problems.push(`${page} links to ${url}, which does not exist`);
      } else if (fragment && target.endsWith(".html")) {
        if (!readFileSync(target, "utf8").includes(`id="${fragment}"`)) {
          problems.push(`${page} links to ${url}, which has no element with id "${fragment}"`);
        }
      }
    }
  }
  return count;
}

if (!existsSync(join(DIST, "app/index.html"))) {
  console.error("No site build in apps/site/dist. Run pnpm build:web first.");
  process.exit(1);
}
const problems: string[] = [];
checkAppEntry(problems);
checkLanding(problems);
console.log(`Same-site links and sources: ${checkLinks(problems)} checked`);
if (problems.length > 0) {
  console.error(`\nSite check: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
