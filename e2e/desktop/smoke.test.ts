/**
 * Smoke tests of the real desktop app. Run with `pnpm test:desktop`, which builds the binary
 * first and passes its path in MARKDOWN_OS_DESKTOP_BIN. One app at a time: it is single-instance.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { DesktopApp, statusText, typeAfter } from "./app.ts";

const binary = process.env.MARKDOWN_OS_DESKTOP_BIN ?? "";
const fixtures = path.join(import.meta.dirname, "fixtures");
const NOTE =
  "\uFEFF# Note\r\n\r\nFirst paragraph.\r\n\r\n- [ ] task\r\n* star item\r\n\r\n![pic](pic.png)\r\n";

let dir: string;
let app: DesktopApp | null = null;

function workspace(): string {
  const root = path.join(dir, `ws-${Math.random().toString(36).slice(2)}`);
  mkdirSync(path.join(root, "sub"), { recursive: true });
  writeFileSync(path.join(root, "note.md"), NOTE);
  writeFileSync(path.join(root, "sub", "other.md"), "# Other\n\nSecond file.\n");
  copyFileSync(path.join(fixtures, "pic.png"), path.join(root, "pic.png"));
  return root;
}

/** Writes land a little later (autosave debounce, the PDF writer): wait, then compare exactly. */
async function fileBecomes(file: string, expected: string | ((text: string) => boolean)) {
  const read = () => (existsSync(file) ? readFileSync(file, "latin1") : "");
  const done = (text: string) =>
    typeof expected === "string"
      ? Buffer.from(text, "latin1").toString() === expected
      : expected(text);
  const deadline = Date.now() + 5000;
  while (!done(read()) && Date.now() < deadline) await sleep(100);
  if (typeof expected === "string") assert.equal(readFileSync(file, "utf8"), expected);
  else assert.ok(done(read()), `${file} is not complete`);
}

const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

/** The binary in an app bundle of its own identifier, for Launch Services to start. */
function appBundle(): string {
  const bundle = path.join(dir, `E2E-${Math.random().toString(36).slice(2)}.app`);
  mkdirSync(path.join(bundle, "Contents", "MacOS"), { recursive: true });
  copyFileSync(binary, path.join(bundle, "Contents", "MacOS", "markdown-os-e2e"));
  writeFileSync(
    path.join(bundle, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>markdown-os-e2e</string>
<key>CFBundleIdentifier</key><string>com.markdownos.desktop.e2e</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
`,
  );
  return bundle;
}

async function launch(target: string, env: Record<string, string> = {}): Promise<DesktopApp> {
  app = await DesktopApp.launch(binary, [target], env);
  return app;
}

before(() => {
  assert.ok(binary, "MARKDOWN_OS_DESKTOP_BIN is not set: run pnpm test:desktop");
  dir = mkdtempSync(path.join(process.env.MARKDOWN_OS_E2E_TMP ?? tmpdir(), "desktop-e2e-"));
});

afterEach(async () => {
  if (app) await app.quit();
  app = null;
});

after(() => rmSync(dir, { recursive: true, force: true }));

describe("desktop app", () => {
  it("opens a file, and an edit changes only the edited line on disk", async () => {
    const root = workspace();
    const file = path.join(root, "note.md");
    const desktop = await launch(file);
    assert.equal(await desktop.eval("document.title"), "note.md");
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Typed")));
    await fileBecomes(file, NOTE.replace("First paragraph.", "First paragraph. Typed"));
  });

  it("opens a folder with its tree, and files open in tabs", async () => {
    const desktop = await launch(workspace());
    const clickItem = (name: string) =>
      `[...document.querySelectorAll("[role=treeitem]")].find((item) => item.textContent.endsWith(${JSON.stringify(name)}))?.click() === undefined`;
    await desktop.waitFor(`document.querySelectorAll("[role=treeitem]").length >= 2`);
    assert.ok(await desktop.eval(clickItem("note.md")));
    await desktop.waitFor(`document.querySelectorAll("[role=tab]").length === 1`);
    assert.ok(await desktop.eval(clickItem("other.md")));
    await desktop.waitFor(`document.querySelectorAll("[role=tab]").length === 2`);
    await desktop.waitFor(
      `document.querySelector(".ProseMirror")?.textContent.includes("Second file.")`,
    );
  });

  it("shows workspace images and nothing outside the workspace", async () => {
    const root = workspace();
    copyFileSync(path.join(fixtures, "pic.png"), path.join(dir, "outside.png"));
    const desktop = await launch(path.join(root, "note.md"));
    await desktop.waitFor(
      `[...document.querySelectorAll(".ProseMirror img")].some((img) => img.complete && img.naturalWidth > 0)`,
    );
    const origin = process.platform === "win32" ? "http://mdimg.localhost" : "mdimg://localhost";
    await desktop.eval(`(window.__outside = Object.assign(new Image(), {
      src: "${origin}/?doc=note.md&src=../outside.png",
    })) && true`);
    await desktop.waitFor("window.__outside.complete");
    assert.equal(await desktop.eval("window.__outside.naturalWidth"), 0);
  });

  it("hands a second launch's path to the running window", async () => {
    const root = workspace();
    const desktop = await launch(path.join(root, "note.md"));
    const second = spawnSync(binary, [root], { timeout: 10_000 });
    assert.equal(second.error, undefined);
    await desktop.waitFor(`document.querySelectorAll("[role=treeitem]").length >= 2`);
  });

  it("hands a file opened with open -n to the running window", {
    skip: process.platform !== "darwin",
  }, async () => {
    const root = workspace();
    const desktop = await launch(path.join(root, "note.md"));
    const bundle = appBundle();
    try {
      const opened = spawnSync("open", ["-n", "-a", bundle, path.join(root, "sub", "other.md")]);
      assert.equal(opened.status, 0, opened.stderr.toString());
      await desktop.waitFor(`document.title === "other.md"`);
    } finally {
      spawnSync(LSREGISTER, ["-u", bundle]);
    }
  });

  for (const [name, seconds] of [
    ["never answers", 30],
    ["quits meanwhile", 1.5],
  ] as const) {
    it(`starts when the app holding the lock ${name}`, {
      skip: process.platform !== "darwin",
    }, async () => {
      // Not in the temporary folder: a socket's path has at most 104 bytes.
      const home = mkdtempSync("/tmp/mdos-");
      const caches = path.join(home, "Library", "Caches", "com.markdownos.desktop.e2e");
      mkdirSync(caches, { recursive: true });
      const lock = path.join(caches, "instance.lock");
      const holder = spawn("lockf", ["-k", lock, "sleep", String(seconds)]);
      try {
        await sleep(300);
        // No file in the arguments: the launch first looks for files from Launch Services.
        app = await DesktopApp.launch(binary, [], { HOME: home });
      } finally {
        await app?.quit();
        app = null;
        holder.kill();
        rmSync(home, { recursive: true, force: true });
      }
    });
  }

  it("sends launches that start at the same moment to the running window, in turn", async () => {
    const root = workspace();
    const desktop = await launch(path.join(root, "note.md"));
    const others = ["sub/other.md", "note.md", "sub/other.md"].map((file) =>
      spawn(binary, [path.join(root, file)]),
    );
    const codes = await Promise.all(
      others.map((other) => new Promise((resolve) => other.on("exit", resolve))),
    );
    assert.deepEqual(codes, [0, 0, 0]);
    await sleep(1500);
    assert.ok(["note.md", "other.md"].includes(await desktop.eval<string>("document.title")));
    assert.equal(
      await desktop.eval(`document.querySelector("[role=dialog]")?.textContent ?? ""`),
      "",
    );
  });

  it("explains why a launch file cannot be opened", async () => {
    const file = path.join(workspace(), "latin1.md");
    writeFileSync(file, Buffer.from("# caf\xe9\n", "latin1"));
    const desktop = await launch(file);
    await desktop.waitFor(`${statusText()} === "Load failed"`);
    assert.match(
      await desktop.eval<string>(`document.querySelector("[role=dialog]")?.textContent ?? ""`),
      /not valid UTF-8/,
    );
  });

  it("keeps the page under its content security policy", async () => {
    const desktop = await launch(path.join(workspace(), "note.md"));
    // From a timer: scripts that WebView2 runs for the shell may call eval() whatever the policy.
    await desktop.eval(`void setTimeout(() => {
      try { window.cspEval = eval("'eval ran'"); } catch { window.cspEval = "blocked"; }
      const script = document.createElement("script");
      script.textContent = "window.cspInline = 'inline script ran'";
      document.head.append(script);
      window.cspInline ??= "blocked";
    })`);
    await desktop.waitFor("window.cspInline");
    assert.equal(await desktop.eval("window.cspEval"), "blocked");
    assert.equal(await desktop.eval("window.cspInline"), "blocked");
    assert.equal(await desktop.eval("typeof window.__TAURI__"), "undefined");
  });

  it("follows a case-only rename by another program, and saves under the new name", async () => {
    const root = workspace();
    const desktop = await launch(path.join(root, "note.md"));
    renameSync(path.join(root, "note.md"), path.join(root, "Note.md"));
    await desktop.waitFor(`document.title === "Note.md"`);
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Renamed")));
    const file = path.join(root, "Note.md");
    await fileBecomes(file, NOTE.replace("First paragraph.", "First paragraph. Renamed"));
    assert.ok(readdirSync(root).includes("Note.md"));
    assert.ok(!readdirSync(root).includes("note.md"));
  });

  it("enables Edit › Undo and Redo only when they can act", {
    skip: process.platform !== "darwin",
  }, async () => {
    const desktop = await launch(path.join(workspace(), "note.md"));
    const undoKey = (shift: boolean) =>
      `document.querySelector(".ProseMirror").dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: ${shift}, bubbles: true, cancelable: true }))`;
    const menuBecomes = async (expected: [boolean, boolean]) => {
      const deadline = Date.now() + 5000;
      while (JSON.stringify(await desktop.undoMenu()) !== JSON.stringify(expected)) {
        if (Date.now() > deadline) assert.deepEqual(await desktop.undoMenu(), expected);
        await sleep(50);
      }
    };
    await menuBecomes([false, false]);
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Typed")));
    await menuBecomes([true, false]);
    await desktop.eval(undoKey(false));
    await menuBecomes([false, true]);
    await desktop.eval(undoKey(true));
    await menuBecomes([true, false]);
  });

  it("reloads a document changed on disk by another program", async () => {
    const root = workspace();
    const file = path.join(root, "note.md");
    const desktop = await launch(file);
    writeFileSync(file, "# Note\n\nChanged elsewhere.\n");
    await desktop.waitFor(
      `document.querySelector(".ProseMirror").textContent.includes("Changed elsewhere.")`,
    );
  });

  it("exports a PDF with pages, text and links", async () => {
    const root = workspace();
    const file = path.join(root, "report.md");
    writeFileSync(file, readFileSync(path.join(fixtures, "report.md")));
    copyFileSync(path.join(fixtures, "pic.png"), path.join(root, "pic.png"));
    const pdf = path.join(dir, "report.pdf");
    const desktop = await launch(file, { MARKDOWN_OS_E2E_PDF_PATH: pdf });
    const exportItem = `[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("Export to PDF"))`;
    await desktop.eval(`document.querySelector("[aria-label='Open options menu']").click()`);
    // The menu loads on first use.
    await desktop.waitFor(`${exportItem} !== undefined`);
    await desktop.eval(`${exportItem}.click()`);
    await desktop.waitFor(`${statusText()} === "PDF exported"`, 30_000);
    await fileBecomes(pdf, (text) => text.trimEnd().endsWith("%%EOF"));
    const bytes = readFileSync(pdf).toString("latin1");
    assert.ok(bytes.startsWith("%PDF-"));
    const pages = bytes.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
    assert.ok(pages >= 2, `expected several A4 pages, got ${pages}`);
    assert.match(bytes, /\/S\s*\/URI/);
    assert.match(bytes, /\(https:\/\/example\.com\/\)/);
    const [, width, height] =
      /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(bytes)?.map(Number) ?? [];
    // Each engine rounds A4 (595.28 × 841.89 pt) its own way.
    assert.ok(Math.abs(Number(width) - 595.28) < 1, `page width ${width}`);
    assert.ok(Math.abs(Number(height) - 841.89) < 1, `page height ${height}`);
  });

  it("stays open when the user keeps changes that could not be saved", async () => {
    const root = workspace();
    const file = path.join(root, "note.md");
    chmodSync(file, 0o444);
    const desktop = await launch(file);
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Kept")));
    desktop.requestQuit();
    const stay = `[...document.querySelectorAll("[role=dialog] button")].find((button) => button.textContent === "Cancel")`;
    await desktop.waitFor(`${stay} !== undefined`);
    await desktop.eval(`${stay}.click()`);
    // Longer than the shell waits for a page that does not answer.
    await sleep(6000);
    assert.equal(await desktop.eval("1"), 1);
    chmodSync(file, 0o644);
    assert.equal(await desktop.quit(), 0);
    app = null;
    assert.equal(
      readFileSync(file, "utf8"),
      NOTE.replace("First paragraph.", "First paragraph. Kept"),
    );
  });

  it("asks again when the page is replaced while quitting", async () => {
    const root = workspace();
    const file = path.join(root, "note.md");
    chmodSync(file, 0o444);
    const desktop = await launch(file);
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Lost")));
    desktop.requestQuit();
    await desktop.waitFor(`document.querySelector("[role=dialog]") !== null`);
    // A page whose process ended comes back like a reload, with nothing left to save.
    await desktop.eval("location.reload()").catch(() => {});
    assert.equal(await Promise.race([desktop.exited, sleep(10_000).then(() => "running")]), 0);
    app = null;
  });

  it("saves an edit made just before quitting with the window closed", async () => {
    const root = workspace();
    const file = path.join(root, "note.md");
    const desktop = await launch(file);
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Hidden")));
    await desktop.hide();
    assert.equal(await desktop.quit(), 0);
    app = null;
    assert.equal(
      readFileSync(file, "utf8"),
      NOTE.replace("First paragraph.", "First paragraph. Hidden"),
    );
  });

  it("saves an edit made just before quitting", async () => {
    const root = workspace();
    const file = path.join(root, "note.md");
    const desktop = await launch(file);
    assert.ok(await desktop.eval(typeAfter("First paragraph.", " Last words")));
    const code = await desktop.quit();
    app = null;
    assert.equal(code, 0);
    assert.equal(
      readFileSync(file, "utf8"),
      NOTE.replace("First paragraph.", "First paragraph. Last words"),
    );
  });
});
