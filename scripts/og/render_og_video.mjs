#!/usr/bin/env node
/**
 * Render the OG composition to MP4 + static PNG + preview GIF.
 *
 * Usage:
 *   node scripts/og/render_og_video.mjs
 */
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile, copyFile, access } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const COMPOSITION = join(__dirname, "og-composition.html");
const OUT_DIR = join(ROOT, "site", "images");
const WORK_DIR = join(__dirname, ".frames");
const ARTIFACTS = "/opt/cursor/artifacts";

const WIDTH = 1200;
const HEIGHT = 630;
const FPS = 30;
const DURATION = 7;
const TOTAL_FRAMES = FPS * DURATION;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
};

function run(cmd, args, opts = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${cmd} exited with ${code}`));
    });
  });
}

async function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const filePath = resolve(rootDir, "." + urlPath);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end("forbidden");
        return;
      }
      const { readFile } = await import("node:fs/promises");
      const data = await readFile(filePath);
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return { server, port };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  await mkdir(WORK_DIR, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  await rm(WORK_DIR, { recursive: true, force: true });
  await mkdir(WORK_DIR, { recursive: true });

  const { server, port } = await startStaticServer(ROOT);
  const pageUrl = `http://127.0.0.1:${port}/scripts/og/og-composition.html`;
  console.log(`Serving composition at ${pageUrl}`);

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome-stable",
    headless: true,
    args: ["--font-render-hinting=none", "--disable-lcd-text"],
  });

  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });

  await page.goto(pageUrl, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__ogReady === true, null, { timeout: 15000 });
  // Ensure webfonts are ready
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });

  console.log(`Capturing ${TOTAL_FRAMES} frames @ ${FPS}fps…`);
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    const t = i / FPS;
    await page.evaluate((time) => {
      const tl = window.__ogTimeline;
      tl.pause();
      tl.seek(time, false);
    }, t);
    // Let layout settle
    await page.waitForTimeout(8);
    const framePath = join(WORK_DIR, `frame-${String(i).padStart(4, "0")}.png`);
    await page.screenshot({ path: framePath, type: "png", omitBackground: false });
    if (i % 30 === 0) console.log(`  frame ${i}/${TOTAL_FRAMES}`);
  }

  // Mid-loop poster frame (~ editor reveal)
  const posterIdx = Math.round(5.0 * FPS);
  const posterSrc = join(WORK_DIR, `frame-${String(posterIdx).padStart(4, "0")}.png`);
  const ogImage = join(OUT_DIR, "og-image.png");
  await copyFile(posterSrc, ogImage);
  await copyFile(posterSrc, join(ARTIFACTS, "og_poster.png"));

  // First + editor frames for review
  await copyFile(join(WORK_DIR, "frame-0000.png"), join(ARTIFACTS, "og_frame_start.png"));
  await copyFile(join(WORK_DIR, `frame-${String(Math.round(4.8 * FPS)).padStart(4, "0")}.png`), join(ARTIFACTS, "og_frame_editor.png"));

  await browser.close();
  server.close();

  const mp4Out = join(OUT_DIR, "og-video.mp4");
  console.log("Encoding H.264 MP4…");
  await run("ffmpeg", [
    "-y",
    "-framerate",
    String(FPS),
    "-i",
    join(WORK_DIR, "frame-%04d.png"),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-profile:v",
    "high",
    "-level",
    "4.1",
    "-crf",
    "20",
    "-preset",
    "slow",
    "-movflags",
    "+faststart",
    "-an",
    mp4Out,
  ]);

  // Preview GIF (scaled, lower fps) for PR
  const gifOut = join(ARTIFACTS, "og_video_preview.gif");
  console.log("Encoding preview GIF…");
  await run("ffmpeg", [
    "-y",
    "-i",
    mp4Out,
    "-vf",
    "fps=12,scale=600:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3",
    "-loop",
    "0",
    gifOut,
  ]);

  // Also copy MP4 to artifacts
  await copyFile(mp4Out, join(ARTIFACTS, "og_video.mp4"));

  // Write a tiny manifest for verification
  await writeFile(
    join(ARTIFACTS, "og_render_manifest.json"),
    JSON.stringify(
      {
        width: WIDTH,
        height: HEIGHT,
        fps: FPS,
        duration: DURATION,
        frames: TOTAL_FRAMES,
        mp4: mp4Out,
        image: ogImage,
        gif: gifOut,
      },
      null,
      2,
    ),
  );

  // Size check
  const { stat } = await import("node:fs/promises");
  const mp4Stat = await stat(mp4Out);
  console.log(`Done. MP4 ${(mp4Stat.size / (1024 * 1024)).toFixed(2)} MB → ${mp4Out}`);
  console.log(`OG image → ${ogImage}`);
  console.log(`Preview GIF → ${gifOut}`);

  // Cleanup frames to keep repo clean (frames are temp)
  await rm(WORK_DIR, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
