/**
 * Captures the product images of the site from the real editor: the `markdown-os` CLI serves
 * `scripts/sample`, Playwright opens it in light and dark, and sharp writes AVIF and WebP at
 * several widths into `images/`, with their sizes in `images/manifest.json`. The light editor
 * capture also becomes the social card, public/images/og-image.png.
 *
 *   cargo build --release -p markdown-os     (after pnpm build:cli)
 *   pnpm --filter @markdown-os/site capture [path/to/markdown-os]
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "@playwright/test";
import sharp from "sharp";
import { logo } from "../src/icons.ts";
import type { ImageManifest } from "../src/images.ts";

const siteDir = fileURLToPath(new URL("..", import.meta.url));
const imagesDir = join(siteDir, "images");
const binary = process.argv[2] ?? join(siteDir, "../../target/release/markdown-os");

type Scheme = "light" | "dark";

interface Shot {
  name: string;
  viewport: { width: number; height: number };
  mobile: boolean;
  /** Opened through `?file=` instead of the file tree, as on a phone. */
  file?: string;
  /** Output widths in pixels; the largest is the 2x capture itself. */
  widths: number[];
  prepare(page: Page): Promise<void>;
  /** Part of the page to keep, in CSS pixels. Whole viewport when absent. */
  clip?(page: Page): Promise<{ x: number; y: number; width: number; height: number }>;
}

async function openFiles(page: Page, names: string[]): Promise<void> {
  for (const name of names) {
    await page.locator(".sidebar").getByText(name, { exact: true }).first().click();
    await page.locator("[role=tab][aria-selected=true]", { hasText: name }).waitFor();
  }
}

async function settle(page: Page, diagrams: boolean): Promise<void> {
  if (diagrams) await page.locator(".md-mermaid svg").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  // The editor gets focus on open; a blinking caret would differ between light and dark.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
}

const shots: Shot[] = [
  {
    name: "editor",
    viewport: { width: 1440, height: 900 },
    mobile: false,
    widths: [960, 1440, 1920, 2880],
    async prepare(page) {
      await openFiles(page, ["README.md", "PLAN.md", "architecture.md"]);
      await settle(page, true);
    },
  },
  {
    name: "details",
    viewport: { width: 1440, height: 900 },
    mobile: false,
    widths: [720, 1080, 1440, 1960],
    async prepare(page) {
      await openFiles(page, ["architecture.md"]);
      await settle(page, true);
      await page.getByRole("heading", { name: "Open questions" }).evaluate((heading) => {
        heading.scrollIntoView({ block: "start" });
      });
      await page.waitForTimeout(300);
    },
    async clip(page) {
      const heading = await page.getByRole("heading", { name: "Open questions" }).boundingBox();
      const column = await page.locator(".ProseMirror").boundingBox();
      if (!heading || !column) throw new Error("Document not visible");
      return { x: column.x - 40, y: heading.y - 20, width: column.width + 80, height: 600 };
    },
  },
  {
    name: "phone",
    viewport: { width: 390, height: 780 },
    mobile: true,
    file: "PLAN.md",
    widths: [390, 780],
    async prepare(page) {
      await page.locator(".ProseMirror h1").first().waitFor();
      await settle(page, false);
    },
  },
];

async function startCli(folder: string): Promise<{ process: ChildProcess; url: string }> {
  const child = spawn(binary, ["open", folder, "--port", "8790"], {
    env: { ...process.env, BROWSER: "true" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = await new Promise<string>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`markdown-os exited with ${code}`)));
    child.stdout?.on("data", (chunk: Buffer) => {
      const found = /at (http\S+)/.exec(String(chunk));
      if (found?.[1]) resolve(found[1]);
    });
  });
  return { process: child, url };
}

async function capture(browser: Browser, url: string, shot: Shot, scheme: Scheme): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: shot.viewport,
    deviceScaleFactor: 2,
    isMobile: shot.mobile,
    hasTouch: shot.mobile,
    colorScheme: scheme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const address = new URL(url);
  if (shot.file) address.searchParams.set("file", shot.file);
  await page.goto(address.href);
  await shot.prepare(page);
  const clip = shot.clip ? await shot.clip(page) : undefined;
  const png = await page.screenshot(clip ? { clip } : {});
  await context.close();
  return png;
}

async function encode(png: Buffer, name: string, widths: number[]): Promise<ImageManifest[string]> {
  const { width, height } = await sharp(png).metadata();
  for (const target of widths) {
    const resized = sharp(png).resize({ width: target, kernel: "lanczos3" });
    await resized
      .clone()
      .avif({ quality: 62, effort: 7, chromaSubsampling: "4:4:4" })
      .toFile(join(imagesDir, `${name}-${target}.avif`));
    await resized
      .clone()
      .webp({ quality: 82, effort: 6 })
      .toFile(join(imagesDir, `${name}-${target}.webp`));
  }
  return { width, height, widths };
}

/** The 1200x630 card that links to the site show: the name over the light editor capture. */
async function writeOgImage(browser: Browser, editor: Buffer): Promise<void> {
  const font = await readFile(
    join(siteDir, "../../packages/app/src/assets/fonts/inter/inter-latin-600-normal.woff2"),
  );
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<style>
@font-face { font-family: Inter; font-weight: 600; src: url(data:font/woff2;base64,${font.toString("base64")}); }
body { margin: 0; height: 630px; overflow: hidden; background: #f5f5f5; color: #1a1a1a; font: 600 26px Inter; }
header { display: flex; align-items: center; justify-content: space-between; padding: 28px 60px; }
.brand { display: flex; align-items: center; gap: 14px; letter-spacing: -0.01em; }
svg { width: 36px; height: 36px; }
header span:last-child { color: #5f5f5f; font-size: 22px; }
img { display: block; width: 1080px; margin: 0 auto; border: 1px solid #e8e8e8; border-radius: 12px;
  box-shadow: 0 12px 32px -12px rgb(0 0 0 / 0.14); }
</style>
<header><span class="brand">${logo}Markdown-OS</span><span>macOS, Windows and the web</span></header>
<img src="data:image/png;base64,${editor.toString("base64")}" alt="">`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(siteDir, "public/images/og-image.png") });
  await page.close();
}

const work = await mkdtemp(join(tmpdir(), "markdown-os-capture-"));
const folder = join(work, "tidepool");
await cp(join(siteDir, "scripts/sample"), folder, { recursive: true });
await rm(imagesDir, { recursive: true, force: true });
await mkdir(imagesDir);
const cli = await startCli(folder);
const browser = await chromium.launch();
const manifest: ImageManifest = {};
try {
  for (const shot of shots) {
    for (const scheme of ["light", "dark"] as const) {
      const name = `${shot.name}-${scheme}`;
      const png = await capture(browser, cli.url, shot, scheme);
      manifest[name] = await encode(png, name, shot.widths);
      if (name === "editor-light") await writeOgImage(browser, png);
      console.log(`captured ${name}`);
    }
  }
  await writeFile(join(imagesDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
} finally {
  await browser.close();
  cli.process.kill();
  await rm(work, { recursive: true, force: true });
}
