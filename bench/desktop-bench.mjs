#!/usr/bin/env node
// Desktop launch benchmark for the macOS app bundle, ported from the v1 measurement so the numbers
// compare: same modes, same summary keys (results/v1.json "desktop").
//
// Usage:
//   node bench/desktop-bench.mjs --app "path/Markdown-OS Dev.app" --work <scratch dir> --out <file>
//        [--runs 7] [--modes cold,warm] [--settle 8] [--idle 20] [--timeout 60]
//        [--open-file path/doc.md] [--label v2]
//
// The app prints "BENCH_READY <epoch ms>" when MARKDOWN_OS_BENCH=1, from the window's first shown
// frame (apps/desktop/src-tauri/src/window.rs). Every launch gets its own HOME and TMPDIR under --work.
//
// cold = a fresh copy of the bundle for every launch (the OS file cache cannot be purged without
//        root, so this is "first launch of a never-run copy", not a cold disk cache).
// warm = one copy reused, after one discarded launch.
//
// Process tree: WKWebView runs its WebContent, Networking and GPU processes as XPC services that
// launchd starts, not as children. A WebKit process counts as ours when it appeared after our
// spawn and is gone within seconds of our app quitting; it is measured while the app runs.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs, round, sleep, summarize } from "./lib/stats.mjs";

const args = parseArgs(process.argv.slice(2), {
  runs: "7",
  modes: "cold,warm",
  settle: "8",
  idle: "20",
  timeout: "60",
  label: "v2",
});
if (!args.app || !args.work) {
  console.error("--app and --work are required");
  process.exit(2);
}
const APP = resolve(args.app);
const WORK = resolve(args.work);
const RUNS = Number(args.runs);
const MARKER = /BENCH_READY\s+(\d{12,})/;
const WEBKIT = /\/WebKit\.framework\/.*com\.apple\.WebKit\.(WebContent|Networking|GPU)/;
mkdirSync(WORK, { recursive: true });
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);

function bundleExecutable(appPath) {
  const plist = join(appPath, "Contents/Info.plist");
  const exe = execFileSync("plutil", ["-extract", "CFBundleExecutable", "raw", plist]);
  return join(appPath, "Contents/MacOS", exe.toString().trim());
}

const duKB = (p) => Number(execFileSync("du", ["-sk", p]).toString().split(/\s+/)[0]);

function psTable() {
  const out = execFileSync("ps", ["-axww", "-o", "pid=,ppid=,rss=,time=,command="]).toString();
  return out
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({
      pid: +m[1],
      ppid: +m[2],
      rssKB: +m[3],
      cpuSec: cpuSeconds(m[4]),
      command: m[5],
    }));
}

/** `ps` time: [[dd-]hh:]mm:ss.cc */
function cpuSeconds(text) {
  const [days, rest] = text.includes("-") ? text.split("-") : ["0", text];
  return rest.split(":").reduce((s, part) => s * 60 + Number(part), 0) + Number(days) * 86400;
}

function descendants(table, rootPid) {
  const found = new Map();
  const stack = table.filter((p) => p.pid === rootPid);
  while (stack.length) {
    const p = stack.pop();
    if (found.has(p.pid)) continue;
    found.set(p.pid, p);
    for (const child of table) if (child.ppid === p.pid) stack.push(child);
  }
  return [...found.values()];
}

function kind(command) {
  const match = command.match(WEBKIT);
  return match ? `webkit-${match[1].toLowerCase()}` : "main";
}

function footprints(pids) {
  const file = join(WORK, `footprint-${process.pid}.json`);
  try {
    execFileSync("footprint", ["-j", file, ...pids.map(String)], {
      stdio: "ignore",
      timeout: 30000,
    });
    const json = JSON.parse(readFileSync(file, "utf8"));
    return Object.fromEntries(
      (json.processes ?? []).map((p) => [p.pid, round(p.footprint / 2 ** 20)]),
    );
  } catch {
    return {};
  } finally {
    rmSync(file, { force: true });
  }
}

async function launchOnce({ appPath, mode, index }) {
  const home = join(WORK, `home-${mode}-${index}`);
  const tmp = join(WORK, `tmpdir-${mode}-${index}`);
  for (const dir of [home, tmp]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  const before = new Set(psTable().map((p) => p.pid));
  const argv = args["open-file"] ? [resolve(args["open-file"])] : [];
  const env = { ...process.env, HOME: home, TMPDIR: `${tmp}/`, MARKDOWN_OS_BENCH: "1" };
  const t0 = Date.now();
  const child = spawn(bundleExecutable(appPath), argv, { env, stdio: ["ignore", "pipe", "pipe"] });
  let readyEpoch = null;
  let exited = null;
  const onData = (chunk) => {
    const match = chunk.toString().match(MARKER);
    if (match && readyEpoch == null) readyEpoch = Number(match[1]);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code, signal) => (exited = { code, signal }));

  const marks = {};
  const deadline = t0 + Number(args.timeout) * 1000;
  while (readyEpoch == null && !exited && Date.now() < deadline) await sleep(5);
  if (readyEpoch == null) marks.error = `no ready marker ${JSON.stringify(exited)}`;
  else marks.readyPainted = readyEpoch - t0;

  await sleep(Number(args.settle) * 1000);
  const ours = () => {
    const table = psTable();
    const tree = descendants(table, child.pid);
    const webkit = table.filter((p) => !before.has(p.pid) && WEBKIT.test(p.command));
    return [...tree, ...webkit];
  };
  const first = ours();
  const memory = footprints(first.map((p) => p.pid));
  let idle = null;
  if (Number(args.idle) > 0) {
    const start = Date.now();
    const cpuBefore = new Map(first.map((p) => [p.pid, p.cpuSec]));
    await sleep(Number(args.idle) * 1000);
    const wall = (Date.now() - start) / 1000;
    let cpu = 0;
    for (const p of ours()) if (cpuBefore.has(p.pid)) cpu += p.cpuSec - cpuBefore.get(p.pid);
    idle = { windowSec: round(wall, 1), totalCpuPct: round((100 * cpu) / wall, 2) };
  }

  const quitStart = Date.now();
  const tracked = first.map((p) => p.pid);
  try {
    process.kill(child.pid, "SIGTERM");
  } catch {}
  let alive = tracked;
  for (let i = 0; i < 100 && alive.length; i++) {
    await sleep(100);
    const now = new Set(psTable().map((p) => p.pid));
    alive = tracked.filter((pid) => now.has(pid));
  }
  const quitMs = Date.now() - quitStart;
  // WebKit processes still running were started by another app at the same time: not ours.
  const processes = first
    .filter((p) => p.pid === child.pid || !alive.includes(p.pid))
    .map((p) => ({
      pid: p.pid,
      kind: kind(p.command),
      rssMB: round(p.rssKB / 1024),
      footprintMB: memory[p.pid] ?? null,
    }));
  if (alive.includes(child.pid)) {
    try {
      process.kill(child.pid, "SIGKILL");
    } catch {}
  }
  rmSync(home, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
  return {
    mode,
    index,
    readyMs: marks.readyPainted ?? null,
    marks,
    processCount: processes.length,
    totalRssMB: round(processes.reduce((sum, p) => sum + p.rssMB, 0)),
    totalFootprintMB: round(processes.reduce((sum, p) => sum + (p.footprintMB ?? 0), 0)),
    idle,
    quitMs,
    survivorsAfterSigterm10s: alive.includes(child.pid) ? [child.pid] : [],
    processes,
  };
}

const result = {
  meta: {
    tool: "desktop-bench.mjs",
    label: args.label,
    app: basename(APP),
    date: new Date().toISOString(),
    machine: {
      platform: process.platform,
      release: os.release(),
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memGB: round(os.totalmem() / 2 ** 30),
    },
    params: {
      runs: RUNS,
      modes: args.modes,
      settleSec: Number(args.settle),
      idleSec: Number(args.idle),
      ready: "stdout",
      openFile: args["open-file"] ? basename(args["open-file"]) : null,
    },
    bundleSizeKB: duKB(APP),
  },
  runs: [],
};

async function runMode(mode) {
  const copy = (dir) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const target = join(dir, basename(APP));
    execFileSync("ditto", [APP, target]);
    return target;
  };
  if (mode === "warm") {
    const appPath = copy(join(WORK, "warm"));
    const warmup = await launchOnce({ appPath, mode: "warmup", index: 0 });
    log("warm-up ready", warmup.readyMs, warmup.marks.error ?? "");
    for (let i = 1; i <= RUNS; i++) {
      const run = await launchOnce({ appPath, mode, index: i });
      log(
        mode,
        i,
        "ready",
        run.readyMs,
        "procs",
        run.processCount,
        "footprint",
        run.totalFootprintMB,
      );
      result.runs.push(run);
      await sleep(2000);
    }
    rmSync(join(WORK, "warm"), { recursive: true, force: true });
  } else {
    for (let i = 1; i <= RUNS; i++) {
      const dir = join(WORK, `cold-${i}`);
      const appPath = copy(dir);
      await sleep(3000);
      const run = await launchOnce({ appPath, mode, index: i });
      log(
        mode,
        i,
        "ready",
        run.readyMs,
        "procs",
        run.processCount,
        "footprint",
        run.totalFootprintMB,
      );
      result.runs.push(run);
      rmSync(dir, { recursive: true, force: true });
      await sleep(2000);
    }
  }
}

const modes = args.modes.split(",");
for (const mode of modes) await runMode(mode);

result.summary = {};
for (const mode of modes) {
  const runs = result.runs.filter((r) => r.mode === mode && r.readyMs != null);
  result.summary[mode] = {
    readyMs: summarize(runs.map((r) => r.readyMs)),
    marks: { readyPainted: summarize(runs.map((r) => r.marks.readyPainted)) },
    processCount: summarize(runs.map((r) => r.processCount)),
    totalRssMB: summarize(runs.map((r) => r.totalRssMB)),
    totalFootprintMB: summarize(runs.map((r) => r.totalFootprintMB)),
    idleCpuPct: summarize(runs.map((r) => r.idle?.totalCpuPct)),
    quitMs: summarize(runs.map((r) => r.quitMs)),
    runsWithSurvivors: runs.filter((r) => r.survivorsAfterSigterm10s.length).length,
    failures: result.runs.filter((r) => r.mode === mode && r.readyMs == null).length,
  };
}
const out = resolve(args.out ?? join(WORK, `desktop-${args.label}.json`));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
log("wrote", out);
console.log(JSON.stringify(result.summary, null, 2));
