#!/usr/bin/env node
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
// Web editor benchmark (headless Chromium via Playwright).
//
// Usage:
//   node web-bench.mjs --url http://127.0.0.1:8765 --adapter adapters/v1.mjs --out results/v1-web.json
//        [--fixtures doc-10k.md,doc-100k.md,doc-1m.md] [--loads 7] [--opens 5] [--typing-runs 3]
//        [--workspace <dir served by the server; fixtures are restored into it before every page>]
//        [--keys 40] [--key-interval 100] [--scroll-runs 3] [--cpu-throttle 1] [--only load,open,type,serialize,scroll,heap]
//        [--browser chromium|webkit]
//
// WebKit has no DevTools protocol here: CPU throttling, heap figures and JS coverage are Chromium only.
//
// The server at --url must already be serving a workspace that contains the fixture files
// (byte-identical copies of bench/fixtures/*). Typing autosaves into that workspace, so give it a
// throwaway copy. Everything version-specific lives in the adapter module.
import { chromium, webkit } from "@playwright/test";
import { parseArgs, round, sleep, summarize } from "./lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2), {
  adapter: "adapters/v1.mjs",
  fixtures: "doc-10k.md,doc-100k.md,doc-1m.md",
  loads: "7",
  opens: "5",
  "typing-runs": "3",
  keys: "40",
  "key-interval": "100",
  "scroll-runs": "3",
  "cpu-throttle": "1",
  only: "load,open,type,serialize,scroll,heap",
  "fixtures-dir": join(here, "fixtures"),
  browser: "chromium",
});
if (!args.url) {
  console.error("--url is required");
  process.exit(2);
}
const base = args.url.replace(/\/$/, "");
const adapter = (await import(pathToFileURL(resolve(here, args.adapter)).href)).default;
const fixtures = args.fixtures.split(",");
const only = new Set(args.only.split(","));
// Serialization is optional: an app without a page-side entry point to its serializer skips it.
if (!adapter.serialize) only.delete("serialize");
const N_LOADS = Number(args.loads);
const N_OPENS = Number(args.opens);
const N_TYPING = Number(args["typing-runs"]);
const N_KEYS = Number(args.keys);
const KEY_INTERVAL = Number(args["key-interval"]);
const N_SCROLL = Number(args["scroll-runs"]);
const CPU_THROTTLE = Number(args["cpu-throttle"]);
const VIEWPORT = { width: 1400, height: 900 };
const fixtureText = Object.fromEntries(
  fixtures.map((f) => [f, readFileSync(join(args["fixtures-dir"], f), "utf8")]),
);

const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);

const isChromium = args.browser === "chromium";
const browser = isChromium
  ? await chromium.launch({
      channel: "chromium", // full Chromium in new headless mode (real compositor), not headless_shell
      headless: true,
      args: ["--enable-precise-memory-info"],
    })
  : await webkit.launch({ headless: true });

// Instrumentation installed in every page before app scripts run.
function observerInitScript() {
  window.__perf = { longtasks: [], loaf: [], events: [] };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        window.__perf.longtasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        window.__perf.loaf.push({
          start: e.startTime,
          dur: e.duration,
          blocking: e.blockingDuration,
        });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        window.__perf.events.push({
          name: e.name,
          start: e.startTime,
          dur: e.duration,
          ps: e.processingStart,
          pe: e.processingEnd,
          id: e.interactionId,
        });
    }).observe({ type: "event", durationThreshold: 16, buffered: true });
  } catch {}
}

async function newPage() {
  // Restore pristine fixtures in the served workspace (typing autosaves rewrite them).
  if (args.workspace)
    for (const f of fixtures) copyFileSync(join(args["fixtures-dir"], f), join(args.workspace, f));
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  const page = await context.newPage();
  await page.addInitScript(observerInitScript);
  await page.addInitScript(adapter.initScript);
  const cdp = isChromium ? await context.newCDPSession(page) : null;
  await cdp?.send("Performance.enable");
  if (cdp && CPU_THROTTLE > 1)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
  page.setDefaultTimeout(180_000);
  return { context, page, cdp };
}

const nextPaint = () =>
  new Promise((r) =>
    requestAnimationFrame(() => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => r(performance.now());
      ch.port2.postMessage(0);
    }),
  );

async function waitPaintedNow(page) {
  return page.evaluate(`(${nextPaint.toString()})()`);
}

// Fresh page: load the shell, then open `f` from inside the app as soon as the shell is ready.
// Returns times relative to navigation start (performance.now() in the page).
async function loadAndOpen(page, f) {
  await page.goto(adapter.shellUrl(base), { waitUntil: "commit" });
  await page.waitForFunction(adapter.shellReady, null, { polling: "raf" });
  const r = await page.evaluate(
    `(async () => { const tShell = performance.now(); await (${adapter.openInApp.toString()})(${JSON.stringify(f)}); const t = await (${nextPaint.toString()})(); return { tShell, t }; })()`,
  );
  const minChars = Math.floor(fixtureText[f].length * 0.5);
  await page.waitForFunction(adapter.docReady, minChars, { polling: 50, timeout: 300_000 });
  return { shellReadyMs: r.tShell, editableMs: r.t };
}

async function heap(cdp) {
  if (!cdp) return null;
  await cdp.send("HeapProfiler.collectGarbage");
  await sleep(100);
  await cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  return {
    jsHeapUsedMB: round(m.JSHeapUsedSize / 2 ** 20),
    jsHeapTotalMB: round(m.JSHeapTotalSize / 2 ** 20),
    domNodes: m.Nodes,
    documents: m.Documents,
    jsEventListeners: m.JSEventListeners,
  };
}

function lineDiff(a, b) {
  // Multiset line diff: how many original lines are missing from the output, and vice versa.
  const count = (s) => {
    const m = new Map();
    for (const l of s.split("\n")) m.set(l, (m.get(l) || 0) + 1);
    return m;
  };
  const ma = count(a);
  const mb = count(b);
  let missing = 0;
  let added = 0;
  for (const [l, n] of ma) missing += Math.max(0, n - (mb.get(l) || 0));
  for (const [l, n] of mb) added += Math.max(0, n - (ma.get(l) || 0));
  return {
    originalLines: a.split("\n").length,
    outputLines: b.split("\n").length,
    originalLinesChanged: missing,
    outputLinesNotInOriginal: added,
  };
}

const results = {
  meta: {
    tool: "web-bench.mjs",
    adapter: adapter.name,
    url: base,
    date: new Date().toISOString(),
    machine: {
      platform: process.platform,
      release: os.release(),
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memGB: round(os.totalmem() / 2 ** 30),
    },
    browser: `${args.browser} ${browser.version()} (Playwright, headless)`,
    viewport: VIEWPORT,
    cpuThrottle: CPU_THROTTLE,
    params: { N_LOADS, N_OPENS, N_TYPING, N_KEYS, KEY_INTERVAL, N_SCROLL, fixtures },
    fixtureBytes: Object.fromEntries(fixtures.map((f) => [f, Buffer.byteLength(fixtureText[f])])),
  },
};

// ---------------------------------------------------------------- 1. shell load + bytes
if (only.has("load")) {
  log("shell load x", N_LOADS);
  const runs = [];
  let resourcesSample = null;
  let coverage = null;
  const bodies = new Map();
  for (let i = 0; i < N_LOADS; i++) {
    const { context, page, cdp } = await newPage();
    const wantCoverage = i === 0 && isChromium;
    if (wantCoverage) await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await page.goto(adapter.shellUrl(base), { waitUntil: "commit" });
    await page.waitForFunction(adapter.shellReady, null, { polling: "raf" });
    const tReady = await waitPaintedNow(page);
    await page.waitForLoadState("load");
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0];
      const fcp = performance
        .getEntriesByType("paint")
        .find((e) => e.name === "first-contentful-paint");
      return {
        dcl: n.domContentLoadedEventEnd,
        load: n.loadEventEnd,
        responseEnd: n.responseEnd,
        fcp: fcp?.startTime ?? null,
      };
    });
    const lt = await page.evaluate(() => window.__perf.longtasks);
    const run = {
      shellReadyMs: round(tReady),
      ...Object.fromEntries(Object.entries(nav).map(([k, v]) => [`${k}Ms`, round(v)])),
      longTasksBeforeReady: lt.filter((t) => t.start < tReady).length,
      longTaskMsBeforeReady: round(
        lt.filter((t) => t.start < tReady).reduce((a, t) => a + t.dur, 0),
      ),
    };
    if (i === 0) {
      resourcesSample = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .concat(performance.getEntriesByType("navigation"))
          .map((e) => ({
            url: e.name,
            type: e.initiatorType,
            transfer: e.transferSize,
            encoded: e.encodedBodySize,
            decoded: e.decodedBodySize,
            start: e.startTime,
            end: e.responseEnd,
          })),
      );
      // Fetched through the page's context so servers that need its session cookie answer too.
      for (const r of resourcesSample) {
        try {
          bodies.set(r.url, await (await context.request.get(r.url)).body());
        } catch {}
      }
      run.heapAfterShell = await heap(cdp);
      if (wantCoverage) {
        const cov = await page.coverage.stopJSCoverage();
        let total = 0;
        let used = 0;
        const perFile = [];
        for (const entry of cov) {
          if (!entry.url.startsWith("http")) continue;
          const len = entry.source?.length ?? 0;
          // Function-level coverage: count bytes of ranges with count > 0 at top level.
          const ranges = entry.functions.flatMap((f) => f.ranges);
          const usedSet = new Uint8Array(len);
          // Apply ranges in order: outer ranges first (V8 reports nested ranges after parents).
          for (const r of ranges) usedSet.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
          const u = usedSet.reduce((a, b) => a + b, 0);
          total += len;
          used += u;
          perFile.push({ url: entry.url.replace(base, ""), bytes: len, usedBytes: u });
        }
        coverage = {
          totalBytes: total,
          usedBytes: used,
          usedPct: round((100 * used) / total, 1),
          perFile: perFile.sort((a, b) => b.bytes - a.bytes),
        };
      }
    }
    runs.push(run);
    await context.close();
  }
  // Compressed sizes of what was downloaded (what a CDN with gzip/brotli would send).
  const byKind = {};
  const files = [];
  for (const r of resourcesSample) {
    const ext = (
      r.url.split("?")[0].match(/\.([a-z0-9]+)$/i)?.[1] ||
      (r.type === "navigation" ? "html" : "other")
    ).toLowerCase();
    const kind =
      ext === "js"
        ? "js"
        : ext === "css"
          ? "css"
          : ["woff", "woff2", "ttf"].includes(ext)
            ? "font"
            : ext === "html"
              ? "html"
              : "other";
    let gz = null;
    let br = null;
    const buf = bodies.get(r.url);
    if (buf) {
      gz = gzipSync(buf, { level: 9 }).length;
      br = brotliCompressSync(buf).length;
    }
    files.push({
      url: r.url.replace(base, ""),
      kind,
      transfer: r.transfer,
      decoded: r.decoded,
      gzip9: gz,
      brotli: br,
    });
    byKind[kind] ??= { requests: 0, transfer: 0, decoded: 0, gzip9: 0, brotli: 0 };
    const k = byKind[kind];
    k.requests++;
    k.transfer += r.transfer;
    k.decoded += r.decoded;
    k.gzip9 += gz ?? 0;
    k.brotli += br ?? 0;
  }
  results.load = {
    description:
      "Fresh browser context per run (empty HTTP cache). shellReadyMs = navigation start -> app shell visible+interactive (adapter.shellReady) + next paint.",
    summary: Object.fromEntries(
      ["shellReadyMs", "fcpMs", "dclMs", "loadMs", "longTaskMsBeforeReady"].map((k) => [
        k,
        summarize(runs.map((r) => r[k])),
      ]),
    ),
    runs,
    bytesByKind: byKind,
    files: files.sort((a, b) => b.decoded - a.decoded),
    jsCoverageAtShellLoad: coverage,
  };
  log(
    "shell ready median",
    results.load.summary.shellReadyMs.median,
    "ms; JS decoded",
    byKind.js?.decoded,
  );
}

// ---------------------------------------------------------------- 2. open files
if (only.has("open") || only.has("heap") || only.has("serialize")) {
  results.open = {};
  for (const f of fixtures) {
    const cold = [];
    const inApp = [];
    let heapAfter = null;
    let serialize = null;
    for (let i = 0; i < N_OPENS; i++) {
      // Cold open: page load straight into the document.
      {
        const { context, page, cdp } = await newPage();
        const { shellReadyMs, editableMs } = await loadAndOpen(page, f);
        const lt = await page.evaluate(() => window.__perf.longtasks);
        const render = await page.evaluate(() => window.__bench.docReady.at(-1));
        cold.push({
          shellReadyMs: round(shellReadyMs),
          editableMs: round(editableMs),
          setMarkdownMs: round(render.t - render.t0),
          longTaskMs: round(lt.reduce((a, x) => a + x.dur, 0)),
          longestTaskMs: round(Math.max(0, ...lt.map((x) => x.dur))),
        });
        if (i === 0 && (only.has("heap") || only.has("serialize"))) {
          if (only.has("heap")) heapAfter = await heap(cdp);
          if (only.has("serialize")) {
            const times = [];
            let out = "";
            for (let k = 0; k < 5; k++) {
              const r = await page.evaluate(
                `(() => { const t0 = performance.now(); const md = (${adapter.serialize.toString()})(); return { ms: performance.now() - t0, md }; })()`,
              );
              times.push(r.ms);
              out = r.md;
            }
            const orig = fixtureText[f];
            serialize = {
              ms: summarize(times),
              outputBytes: Buffer.byteLength(out),
              identicalToSource: out === orig || out === orig.trimEnd() || `${out}\n` === orig,
              ...lineDiff(orig.trimEnd(), out.trimEnd()),
            };
            writeFileSync(join(here, "results", `roundtrip-${adapter.name}-${f}`), out);
          }
        }
        await context.close();
      }
      // In-app open: shell already loaded, open the file from inside the app.
      if (only.has("open")) {
        const { context, page } = await newPage();
        await page.goto(adapter.shellUrl(base));
        await page.waitForFunction(adapter.shellReady, null, { polling: "raf" });
        await sleep(300);
        const r = await page.evaluate(
          `(async () => { await new Promise(r => setTimeout(r, 50)); const nLt = window.__perf.longtasks.length; const t0 = performance.now(); await (${adapter.openInApp.toString()})(${JSON.stringify(f)}); const t1 = await (${nextPaint.toString()})(); const lt = window.__perf.longtasks.slice(nLt); return { ms: t1 - t0, longTaskMs: lt.reduce((a, x) => a + x.dur, 0), longestTaskMs: Math.max(0, ...lt.map(x => x.dur)) }; })()`,
        );
        inApp.push({
          openMs: round(r.ms),
          longTaskMs: round(r.longTaskMs),
          longestTaskMs: round(r.longestTaskMs),
        });
        await context.close();
      }
    }
    results.open[f] = {
      coldOpen: {
        description:
          "fresh context: navigation start -> shell ready -> adapter.openInApp(file) -> next paint",
        shellReadyMs: summarize(cold.map((x) => x.shellReadyMs)),
        editableMs: summarize(cold.map((x) => x.editableMs)),
        setMarkdownMs: summarize(cold.map((x) => x.setMarkdownMs)),
        longestTaskMs: summarize(cold.map((x) => x.longestTaskMs)),
        runs: cold,
      },
      inAppOpen: only.has("open")
        ? {
            openMs: summarize(inApp.map((x) => x.openMs)),
            longestTaskMs: summarize(inApp.map((x) => x.longestTaskMs)),
            runs: inApp,
          }
        : null,
      heapAfterOpen: heapAfter,
      serialize,
    };
    log(
      f,
      "cold editable median",
      results.open[f].coldOpen.editableMs.median,
      "in-app",
      results.open[f].inAppOpen?.openMs.median,
      "serialize",
      serialize?.ms.median,
    );
  }
}

// ---------------------------------------------------------------- 3. typing latency
async function typingRun(f, fraction) {
  const { context, page } = await newPage();
  await loadAndOpen(page, f);
  await sleep(1500); // let post-load async work (mermaid etc.) settle
  // Place the caret with a real click at the start of the paragraph at `fraction` of the document.
  const target = await page.evaluate(
    ({ sel, fraction }) => {
      const ps = [...document.querySelectorAll(sel)].filter(
        (p) => (p.textContent || "").length > 40,
      );
      const p = ps[Math.min(ps.length - 1, Math.floor(fraction * ps.length))];
      p.scrollIntoView({ block: "center" });
      return { index: ps.indexOf(p), count: ps.length };
    },
    { sel: adapter.paragraphSelector, fraction },
  );
  await sleep(300);
  const box = await page.evaluate(
    ({ sel, index }) => {
      const ps = [...document.querySelectorAll(sel)].filter(
        (p) => (p.textContent || "").length > 40,
      );
      const r = document.createRange();
      const tn = document.createTreeWalker(ps[index], NodeFilter.SHOW_TEXT).nextNode();
      r.setStart(tn, 0);
      r.setEnd(tn, 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + 1, y: b.top + b.height / 2 };
    },
    { sel: adapter.paragraphSelector, index: target.index },
  );
  await page.mouse.click(box.x, box.y);
  await sleep(500);
  // In-page probe: keydown (capture, first listener) -> next paint via rAF + MessageChannel.
  await page.evaluate(() => {
    window.__keys = [];
    window.addEventListener(
      "keydown",
      (e) => {
        const rec = { ts: e.timeStamp, key: e.key, inputDone: null, paint: null };
        window.__keys.push(rec);
        requestAnimationFrame(() => {
          rec.rafAt = performance.now();
          const ch = new MessageChannel();
          ch.port1.onmessage = () => (rec.paint = performance.now());
          ch.port2.postMessage(0);
        });
      },
      true,
    );
    window.addEventListener("input", () => {
      const rec = window.__keys.at(-1);
      if (rec && rec.inputDone == null) rec.inputDone = performance.now();
    });
    window.__typingStart = performance.now();
  });
  const text = "the quick brown fox jumps over the lazy dog ".repeat(4).slice(0, N_KEYS);
  const sendTimes = [];
  for (const ch of text) {
    const t0 = Date.now();
    await page.keyboard.press(ch === " " ? "Space" : ch);
    sendTimes.push(Date.now() - t0);
    const left = KEY_INTERVAL - (Date.now() - t0);
    if (left > 0) await sleep(left);
  }
  await sleep(1500);
  const data = await page.evaluate(() => {
    const start = window.__typingStart;
    return {
      keys: window.__keys,
      longtasks: window.__perf.longtasks.filter((t) => t.start >= start),
      loaf: window.__perf.loaf.filter((t) => t.start >= start),
      events: window.__perf.events.filter((t) => t.start >= start && t.id > 0),
    };
  });
  // Verify the text actually landed in the document.
  const landed = await page.evaluate(
    ({ sel, needle }) => document.querySelector(sel).textContent.includes(needle),
    { sel: adapter.editorSelector, needle: text.trim().slice(0, 20) },
  );
  await context.close();
  const lat = data.keys.filter((k) => k.paint != null).map((k) => k.paint - k.ts);
  const proc = data.keys.filter((k) => k.inputDone != null).map((k) => k.inputDone - k.ts);
  // Event Timing: max duration per interaction (only interactions >= 16 ms are reported).
  const perInteraction = new Map();
  for (const e of data.events)
    perInteraction.set(e.id, Math.max(perInteraction.get(e.id) || 0, e.dur));
  return {
    paragraph: target,
    landed,
    keystrokes: data.keys.length,
    latencyMs: lat,
    inputProcessingMs: proc,
    cdpSendMs: sendTimes,
    longTasks: data.longtasks.length,
    longTaskMsTotal: data.longtasks.reduce((a, t) => a + t.dur, 0),
    longestTaskMs: Math.max(0, ...data.longtasks.map((t) => t.dur)),
    loafCount: data.loaf.length,
    eventTimingInteractionsOver16ms: perInteraction.size,
    eventTimingMaxMs: Math.max(0, ...perInteraction.values()),
  };
}

if (only.has("type")) {
  results.typing = {};
  for (const f of fixtures) {
    for (const [label, fraction] of [
      ["start", 0],
      ["middle", 0.5],
    ]) {
      log("typing", f, label);
      const runs = [];
      for (let i = 0; i < N_TYPING; i++) runs.push(await typingRun(f, fraction));
      const allLat = runs.flatMap((r) => r.latencyMs);
      const allProc = runs.flatMap((r) => r.inputProcessingMs);
      results.typing[`${f}@${label}`] = {
        latencyMs: summarize(allLat),
        inputProcessingMs: summarize(allProc),
        longTasksPerRun: summarize(runs.map((r) => r.longTasks)),
        longestTaskMs: summarize(runs.map((r) => r.longestTaskMs)),
        eventTimingMaxMs: summarize(runs.map((r) => r.eventTimingMaxMs)),
        allLanded: runs.every((r) => r.landed),
        perRun: runs.map((r) => ({
          paragraph: r.paragraph,
          keystrokes: r.keystrokes,
          latency: summarize(r.latencyMs),
          longTasks: r.longTasks,
          longTaskMsTotal: round(r.longTaskMsTotal),
          longestTaskMs: round(r.longestTaskMs),
          loafCount: r.loafCount,
          eventTimingInteractionsOver16ms: r.eventTimingInteractionsOver16ms,
          cdpSendMs: summarize(r.cdpSendMs),
        })),
        rawLatencyMs: allLat.map((x) => round(x, 1)),
      };
      log(
        "  latency median/p95/max",
        results.typing[`${f}@${label}`].latencyMs.median,
        results.typing[`${f}@${label}`].latencyMs.p95,
        results.typing[`${f}@${label}`].latencyMs.max,
      );
    }
  }
}

// ---------------------------------------------------------------- 4. scroll smoothness
if (only.has("scroll")) {
  results.scroll = {};
  for (const f of fixtures) {
    const runs = [];
    for (let i = 0; i < N_SCROLL; i++) {
      const { context, page } = await newPage();
      await loadAndOpen(page, f);
      await sleep(1500);
      const rect = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        el.scrollTop = 0;
        const b = el.getBoundingClientRect();
        return {
          x: b.left + b.width / 2,
          y: b.top + b.height / 2,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        };
      }, adapter.scrollSelector);
      await page.mouse.move(rect.x, rect.y);
      await page.evaluate(() => {
        window.__frames = [];
        window.__scrollStart = performance.now();
        window.__scrolling = true;
        const loop = (t) => {
          window.__frames.push(t);
          if (window.__scrolling) requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
      const WHEELS = 200;
      for (let k = 0; k < WHEELS; k++) {
        const t0 = Date.now();
        await page.mouse.wheel(0, 120);
        const left = 16 - (Date.now() - t0);
        if (left > 0) await sleep(left);
      }
      await sleep(300);
      const d = await page.evaluate((sel) => {
        window.__scrolling = false;
        const start = window.__scrollStart;
        return {
          frames: window.__frames,
          longtasks: window.__perf.longtasks.filter((t) => t.start >= start),
          scrollTop: document.querySelector(sel).scrollTop,
          dur: performance.now() - start,
        };
      }, adapter.scrollSelector);
      await context.close();
      const iv = [];
      for (let k = 1; k < d.frames.length; k++) iv.push(d.frames[k] - d.frames[k - 1]);
      runs.push({
        durationMs: round(d.dur),
        frames: d.frames.length,
        avgFps: round((1000 * d.frames.length) / d.dur, 1),
        frameIntervalMs: summarize(iv),
        framesOver33ms: iv.filter((x) => x > 33.4).length,
        framesOver50ms: iv.filter((x) => x > 50).length,
        longTasks: d.longtasks.length,
        longestTaskMs: round(Math.max(0, ...d.longtasks.map((t) => t.dur))),
        scrolledPx: d.scrollTop,
        scrollablePx: rect.scrollHeight - rect.clientHeight,
      });
    }
    results.scroll[f] = {
      runs,
      avgFps: summarize(runs.map((r) => r.avgFps)),
      p95FrameMs: summarize(runs.map((r) => r.frameIntervalMs.p95)),
      maxFrameMs: summarize(runs.map((r) => r.frameIntervalMs.max)),
      framesOver33ms: summarize(runs.map((r) => r.framesOver33ms)),
    };
    log(
      "scroll",
      f,
      "fps median",
      results.scroll[f].avgFps.median,
      "max frame",
      results.scroll[f].maxFrameMs.median,
    );
  }
}

await browser.close();
const out = resolve(args.out || join(here, "results", `web-${adapter.name}.json`));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
log("wrote", out);
