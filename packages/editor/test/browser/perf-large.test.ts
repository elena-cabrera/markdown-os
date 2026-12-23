import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import doc1m from "../../../../bench/fixtures/doc-1m.md?raw";
import doc100k from "../../../../bench/fixtures/doc-100k.md?raw";
import { repeated, smallBlocks } from "../../../../bench/lib/large-docs.ts";
import "../../../app/src/styles/fonts.css";
import { type Harness, nextFrame, setup } from "./harness.ts";

// The app's fonts: WebKit lays out text in Inter far more slowly than in a system font.
document.documentElement.style.setProperty("--font-sans", '"Inter", "Inter Fallback", sans-serif');
document.documentElement.style.setProperty("--font-mono", '"JetBrains Mono", monospace');
await Promise.all(
  ["16px Inter", "600 16px Inter", "13px 'JetBrains Mono'"].map((f) => document.fonts.load(f)),
);

/**
 * Milliseconds for large documents, run by hand (`perf*` files are not run in CI):
 *   pnpm vitest run --project browser --browser=webkit packages/editor/test/browser/perf-large.test.ts --silent=false
 */

let h: Harness;
afterEach(() => h?.destroy());

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const fmt = (value: number) => value.toFixed(0);

/** Resolves after the next frame has been produced. */
function painted(): Promise<number> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve(performance.now());
      channel.port2.postMessage(0);
    }),
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Open {
  parse: number;
  show: number;
  layout: number;
  firstPaint: number;
  settled: number;
  nodes: number;
}

/** Parse, show (with the layout it forces), first paint, and the time until frames are short again. */
async function open(text: string): Promise<Open> {
  h = setup("", 800);
  await nextFrame();
  const start = performance.now();
  const session = h.editor.createSession(text);
  const parsed = performance.now();
  h.editor.show(session);
  const shown = performance.now();
  void h.dom().offsetHeight;
  const laidOut = performance.now();
  const paint = await painted();
  let settled = paint;
  let last = paint;
  for (let quiet = 0; quiet < 10; ) {
    const now = await painted();
    if (now - last < 50) quiet++;
    else {
      quiet = 0;
      settled = now;
    }
    last = now;
  }
  return {
    parse: parsed - start,
    show: shown - parsed,
    layout: laidOut - shown,
    firstPaint: paint - start,
    settled: settled - start,
    nodes: h.mount.getElementsByTagName("*").length,
  };
}

/** 240 frames of 120 px from the top, like a mouse wheel. */
async function scroll() {
  const frames: number[] = [];
  h.mount.scrollTop = 0;
  await sleep(300);
  let previous = await painted();
  for (let i = 0; i < 240; i++) {
    h.mount.scrollTop += 120;
    const now = await painted();
    frames.push(now - previous);
    previous = now;
  }
  frames.sort((a, b) => a - b);
  return {
    p95: frames[Math.floor(frames.length * 0.95)] ?? 0,
    max: frames.at(-1) ?? 0,
    over33: frames.filter((f) => f > 33.4).length,
  };
}

/** Key to next frame in a paragraph in the middle of the document. */
async function typing() {
  h.mount.scrollTop = h.mount.scrollHeight / 2;
  await sleep(500);
  // The laid-out paragraph closest to the middle of the view, brought to its centre.
  const box = h.mount.getBoundingClientRect();
  const middle = (box.top + box.bottom) / 2;
  const distance = (p: Element) => Math.abs(p.getBoundingClientRect().top - middle);
  const target = [...h.dom().querySelectorAll(":scope > p")]
    .filter((p) => p.getBoundingClientRect().height > 0 && (p.textContent?.length ?? 0) > 2)
    .sort((a, b) => distance(a) - distance(b))[0];
  if (!target) throw new Error("no paragraph laid out");
  target.scrollIntoView({ block: "center" });
  await sleep(300);
  h.dom().focus({ preventScroll: true });
  const text = document.createTreeWalker(target, NodeFilter.SHOW_TEXT).nextNode();
  if (!text) throw new Error("paragraph without text");
  getSelection()?.collapse(text, 1);
  await sleep(300);
  let keyAt = 0;
  const onKey = () => {
    keyAt = performance.now();
  };
  window.addEventListener("keydown", onKey, true);
  const times: number[] = [];
  for (let i = 0; i < 15; i++) {
    await userEvent.keyboard("x");
    times.push((await painted()) - keyAt);
  }
  window.removeEventListener("keydown", onKey, true);
  return median(times);
}

const docs: [string, () => string][] = [
  ["100 KB", () => doc100k],
  ["1 MB", () => doc1m],
  ["1 MB small blocks", () => smallBlocks(1024 * 1024)],
  ["5 MB", () => repeated(doc1m, 5)],
];

describe("large documents", () => {
  for (const [name, text] of docs) {
    it(`opens, scrolls and types in ${name}`, async () => {
      const runs: Open[] = [];
      for (let run = 0; run < 3; run++) runs.push(await open(text()));
      const pick = (key: keyof Open) =>
        `${fmt(median(runs.map((r) => r[key])))}/${fmt(Math.min(...runs.map((r) => r[key])))}`;
      const scrolling = await scroll();
      const key = await typing();
      console.info(
        `${name}: parse ${pick("parse")} show ${pick("show")} layout ${pick("layout")} first paint ${pick("firstPaint")} settled ${pick("settled")} ms (median/min) | nodes ${runs[0]?.nodes} | scroll p95 ${fmt(scrolling.p95)} max ${fmt(scrolling.max)} over33 ${scrolling.over33} | key to paint ${key.toFixed(1)} ms`,
      );
      expect(runs[0]?.nodes).toBeGreaterThan(0);
    }, 300_000);
  }
});
