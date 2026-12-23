/**
 * Records the video of the social card, public/images/og-video.mp4: someone writes a note in
 * the real editor. Time is counted in frames, so the pace never depends on this machine.
 * Needs ffmpeg and the same binary as capture.ts.
 *
 *   pnpm --filter @markdown-os/site capture:video [path/to/markdown-os]
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { serveSample } from "./sample-cli.ts";
import { CARD, EDITOR, openSocialCard } from "./social-card.ts";

const output = fileURLToPath(new URL("../public/images/og-video.mp4", import.meta.url));
const FPS = 30;
const NOTE = "notes/launch.md";
/** Typed as is: the editor turns the markdown into formatting on the way. */
const TEXT = [
  "# Launch day",
  "Write **markdown** and see the *result*.",
  "## Before noon",
  "[x] Tag the release",
  "Post the notes",
];

const cli = await serveSample({ [NOTE]: "" });
const browser = await chromium.launch();
const ffmpeg = spawn(
  "ffmpeg",
  // biome-ignore format: one option and its value per line
  [
    "-y", "-loglevel", "error",
    "-f", "image2pipe",
    "-framerate", String(FPS),
    "-i", "-",
    "-c:v", "libx264",
    "-preset", "veryslow",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    output,
  ],
  { stdio: ["pipe", "inherit", "inherit"] },
);
try {
  const card = await openSocialCard(browser);
  const page = await browser.newPage({
    viewport: { width: EDITOR.width, height: CARD.height - EDITOR.top },
    reducedMotion: "reduce",
  });
  const address = new URL(cli.url);
  address.searchParams.set("file", NOTE);
  await page.goto(address.href);
  const editor = page.locator(".ProseMirror");
  await editor.waitFor();
  await page.evaluate(() => document.fonts.ready);
  // The caret stays lit: it would blink at the pace of the recording, not of the video.
  await page.addStyleTag({ content: ".ProseMirror { caret-animation: manual; }" });
  await editor.click();

  const hold = async (frames: number) => {
    const shot = await card.render(await page.screenshot({ caret: "initial" }));
    for (let i = 0; i < frames; i++)
      if (!ffmpeg.stdin.write(shot)) await once(ffmpeg.stdin, "drain");
  };
  await hold(15);
  for (const [i, line] of TEXT.entries()) {
    if (i > 0) await page.keyboard.press("Enter");
    await hold(4);
    for (const char of line) {
      await page.keyboard.type(char);
      await hold(1);
    }
    await hold(5);
  }
  await page.getByRole("checkbox").last().click();
  await hold(8);
  await page.getByRole("status").getByText("Saved", { exact: true }).waitFor();
  await hold(45);
} finally {
  ffmpeg.stdin.end();
  await browser.close();
  await cli.stop();
}
const [code] = await once(ffmpeg, "close");
if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
