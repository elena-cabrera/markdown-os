import { readFile } from "node:fs/promises";
import type { Browser } from "@playwright/test";
import { logo } from "../src/icons.ts";

export const CARD = { width: 1200, height: 630 };
/** The editor on the card. It runs off the bottom edge. */
export const EDITOR = { left: 60, top: 93, width: 1080 };

const interFile = new URL(
  "../../packages/app/src/assets/fonts/inter/inter-latin-600-normal.woff2",
  import.meta.url,
);

/** The card that links to the site show: the name over the editor. */
export interface SocialCard {
  /** The card with `editor`, a PNG of the app, in it. */
  render(editor: Buffer): Promise<Buffer>;
  close(): Promise<void>;
}

export async function openSocialCard(browser: Browser): Promise<SocialCard> {
  const font = await readFile(interFile);
  const page = await browser.newPage({ viewport: CARD });
  await page.setContent(`<style>
@font-face { font-family: Inter; font-weight: 600; src: url(data:font/woff2;base64,${font.toString("base64")}); }
body { margin: 0; height: ${CARD.height}px; overflow: hidden; background: #f5f5f5; color: #1a1a1a; font: 600 26px Inter; }
header { box-sizing: border-box; height: ${EDITOR.top - 1}px; display: flex; align-items: center;
  justify-content: space-between; padding: 0 ${EDITOR.left}px; }
.brand { display: flex; align-items: center; gap: 14px; letter-spacing: -0.01em; }
svg { width: 36px; height: 36px; }
header span:last-child { color: #5f5f5f; font-size: 22px; }
img { display: block; width: ${EDITOR.width}px; margin: 0 auto; border: 1px solid #e8e8e8; border-radius: 12px;
  box-shadow: 0 12px 32px -12px rgb(0 0 0 / 0.14); }
</style>
<header><span class="brand">${logo}Markdown-OS</span><span>macOS, Windows and the web</span></header>
<img alt="">`);
  await page.evaluate(() => document.fonts.ready);
  return {
    async render(editor) {
      await page.locator("img").evaluate((img: HTMLImageElement, data) => {
        img.src = `data:image/png;base64,${data}`;
        return img.decode();
      }, editor.toString("base64"));
      return page.screenshot();
    },
    close: () => page.close(),
  };
}
