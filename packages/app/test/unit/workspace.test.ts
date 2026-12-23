import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Boot, PlatformError } from "../../src/platform/types.ts";
import { MAX_TABS } from "../../src/state/workspace.ts";
import { startWorkspace } from "../support/workspace-harness.ts";

const tick = () => vi.advanceTimersByTimeAsync(0);
const afterAutosave = () => vi.advanceTimersByTimeAsync(400);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("opening documents", () => {
  it("opens ?file= when it exists", async () => {
    const { workspace, location } = await startWorkspace(
      { "a.md": "A", "b/c.md": "C" },
      { param: "b/c.md" },
    );
    expect(workspace.active.value?.path.value).toBe("b/c.md");
    expect(location.title).toBe("b/c.md");
  });

  it("falls back to the first file in tree order in the browser workspace", async () => {
    const { workspace, location } = await startWorkspace(
      { "z.md": "Z", "docs/a.md": "A" },
      { info: { kind: "browser", location: null, file: null }, param: "missing.md" },
    );
    expect(workspace.active.value?.path.value).toBe("docs/a.md");
    expect(location.param).toBe("docs/a.md");
  });

  it("shows nothing in a folder until a file is chosen", async () => {
    const { workspace, status, location } = await startWorkspace({ "a.md": "A" });
    expect(workspace.active.value).toBeNull();
    expect(status.text).toBe("Select a file");
    expect(location.title).toBe("Markdown-OS");
  });

  it("opens the only document of a file workspace, titled by its basename", async () => {
    const { workspace, location } = await startWorkspace(
      { "notes.md": "N" },
      { info: { kind: "file", location: "/x/notes.md", file: "notes.md" } },
    );
    expect(workspace.active.value?.path.value).toBe("notes.md");
    expect(workspace.hasTabs.value).toBe(false);
    expect(location.title).toBe("notes.md");
  });

  it("never writes a file that was only viewed", async () => {
    const { workspace, platform } = await startWorkspace({ "a.md": "A\r\n", "b.md": "B" });
    await workspace.open("a.md");
    await workspace.open("b.md");
    await workspace.open("a.md");
    await vi.advanceTimersByTimeAsync(5000);
    expect(platform.writes).toEqual([]);
  });

  it(`refuses a tab beyond ${MAX_TABS}`, async () => {
    const files = Object.fromEntries(
      Array.from({ length: MAX_TABS + 1 }, (_, i) => [`f${i}.md`, ""]),
    );
    const { workspace, status } = await startWorkspace(files);
    for (let i = 0; i < MAX_TABS; i++) await workspace.open(`f${i}.md`);
    await workspace.open(`f${MAX_TABS}.md`);
    expect(workspace.tabs.value).toHaveLength(MAX_TABS);
    expect(workspace.active.value?.path.value).toBe(`f${MAX_TABS - 1}.md`);
    expect(status.text).toBe("Close a tab to open more files");
  });

  it("reports a document that cannot be read", async () => {
    const { workspace, status, prompts } = await startWorkspace({});
    await workspace.open("gone.md");
    expect(status.text).toBe("Load failed");
    expect(prompts.errors).toHaveLength(1);
    expect(workspace.tabs.value).toEqual([]);
  });
});

describe("autosave", () => {
  it("writes 400 ms after the last edit, against the revision it read", async () => {
    const { workspace, platform, status, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    type("A1");
    expect(workspace.active.value?.dirty.value).toBe(true);
    expect(status.text).toBe("Unsaved changes");
    await afterAutosave();
    expect(platform.writes).toEqual([{ path: "a.md", text: "A1", base: "r1" }]);
    expect(workspace.active.value?.dirty.value).toBe(false);
    expect(status.text).toBe("Saved");
  });

  it("says Stored in browser for the browser workspace", async () => {
    const { workspace, status, type } = await startWorkspace(
      { "a.md": "A" },
      { info: { kind: "browser", location: null, file: null } },
    );
    await workspace.open("a.md");
    type("A1");
    await afterAutosave();
    expect(status.text).toBe("Stored in browser");
  });

  it("keeps edits typed during a slow write and saves them next", async () => {
    const { workspace, platform, status, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.holdWrites = true;
    type("A1");
    await afterAutosave();
    type("A12");
    platform.release();
    await tick();
    expect(status.text).toBe("Unsaved changes");
    await afterAutosave();
    platform.release();
    await tick();
    expect(status.text).toBe("Saved");
    expect(platform.writes.map((write) => write.text)).toEqual(["A1", "A12"]);
    expect(platform.text("a.md")).toBe("A12");
    expect(workspace.active.value?.dirty.value).toBe(false);
  });

  it("saves the document being left before switching tabs", async () => {
    const { workspace, platform, type } = await startWorkspace({ "a.md": "A", "b.md": "B" });
    await workspace.open("a.md");
    type("A1");
    await workspace.open("b.md");
    expect(platform.text("a.md")).toBe("A1");
    expect(workspace.active.value?.path.value).toBe("b.md");
  });

  it("shows Save failed and stays dirty when the write fails", async () => {
    const { workspace, platform, status, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.failWrites = new PlatformError("io", "disk full");
    type("A1");
    await afterAutosave();
    expect(status.text).toBe("Save failed");
    expect(workspace.hasUnsaved()).toBe(true);
  });
});

describe("conflicts and external changes", () => {
  it.each(["read", "compared"])("asks once when a save meets the change being %s", async (step) => {
    const { workspace, platform, editor, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    const unanswered = (question: string) => () => {
      prompts.asked.push(question);
      return new Promise<never>(() => {});
    };
    prompts.conflict = unanswered("conflict");
    prompts.reloadExternal = unanswered("reload");
    platform.holdWrites = true;
    type("mine");
    await afterAutosave();
    platform.externalWrite("a.md", "theirs");
    let finish = () => {};
    const slow = new Promise<void>((resolve) => {
      finish = resolve;
    });
    if (step === "read") {
      const read = platform.readDoc.bind(platform);
      platform.readDoc = (path) => slow.then(() => read(path));
    } else {
      const markdown = editor.markdown.bind(editor);
      editor.markdown = (session) => slow.then(() => markdown(session));
    }
    void workspace.handleEvent({ type: "doc-changed", path: "a.md" });
    platform.release();
    await tick();
    expect(prompts.asked).toEqual(["conflict"]);
    finish();
    await tick();
    expect(prompts.asked).toEqual(["conflict"]);
  });

  it("asks before overwriting a file changed on disk, and overwrites on Save My Changes", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.externalWrite("a.md", "theirs");
    prompts.conflictAnswer = "save";
    type("mine");
    await afterAutosave();
    expect(prompts.asked).toEqual(["conflict"]);
    expect(platform.text("a.md")).toBe("mine");
    expect(platform.writes.at(-1)?.base).toBeNull();
  });

  it("reloads the disk version on Discard My Changes", async () => {
    const { workspace, platform, prompts, editor, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.externalWrite("a.md", "theirs");
    prompts.conflictAnswer = "discard";
    type("mine");
    await afterAutosave();
    const session = workspace.active.value?.session;
    expect(session && (await editor.markdown(session))).toBe("theirs");
    expect(platform.text("a.md")).toBe("theirs");
    expect(workspace.active.value?.dirty.value).toBe(false);
  });

  it("reloads a clean document silently", async () => {
    const { workspace, platform, prompts, editor, status } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.externalWrite("a.md", "new");
    await workspace.handleEvent({ type: "doc-changed", path: "a.md" });
    const session = workspace.active.value?.session;
    expect(session && (await editor.markdown(session))).toBe("new");
    expect(status.text).toBe("Reloaded from disk");
    expect(prompts.asked).toEqual([]);
    expect(workspace.active.value?.dirty.value).toBe(false);
  });

  it("ignores a change whose content equals the editor's", async () => {
    const { workspace, platform, status, type, prompts } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    type("same");
    platform.externalWrite("a.md", "same");
    await workspace.handleEvent({ type: "doc-changed", path: "a.md" });
    expect(prompts.asked).toEqual([]);
    expect(workspace.active.value?.dirty.value).toBe(false);
    expect(status.text).not.toBe("Reloaded from disk");
  });

  it("asks about the active dirty document; Keep mine saves the user's version", async () => {
    const { workspace, platform, prompts, status, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    type("mine");
    platform.externalWrite("a.md", "theirs");
    prompts.reloadAnswer = false;
    await workspace.handleEvent({ type: "doc-changed", path: "a.md" });
    expect(status.text).toBe("External change ignored");
    await afterAutosave();
    expect(prompts.asked).toEqual(["reload"]);
    expect(platform.text("a.md")).toBe("mine");
  });

  it("asks once when the change event arrives while the autosave conflict is being asked", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    let answer: (choice: "save") => void = () => {};
    prompts.conflict = () => {
      prompts.asked.push("conflict");
      return new Promise((resolve) => {
        answer = resolve;
      });
    };
    type("mine");
    platform.externalWrite("a.md", "theirs");
    await afterAutosave();
    await workspace.handleEvent({ type: "doc-changed", path: "a.md" });
    answer("save");
    await afterAutosave();
    expect(prompts.asked).toEqual(["conflict"]);
    expect(platform.text("a.md")).toBe("mine");
  });

  it("flags a dirty background tab and asks when it is activated", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({
      "a.md": "A",
      "b.md": "B",
    });
    await workspace.open("a.md");
    // The save made on leaving a.md fails, so it stays dirty in the background.
    platform.failWrites = new PlatformError("io", "offline");
    type("mine");
    await workspace.open("b.md");
    platform.failWrites = null;
    const a = workspace.find("a.md");
    expect(a?.dirty.value).toBe(true);

    platform.externalWrite("a.md", "theirs");
    await workspace.handleEvent({ type: "doc-changed", path: "a.md" });
    expect(prompts.asked).toEqual([]);
    prompts.conflictAnswer = "cancel";
    if (a) await workspace.activate(a);
    expect(prompts.asked).toEqual(["conflict"]);
    expect(workspace.active.value?.path.value).toBe("b.md");
  });

  it("writes pending edits at once when the session ends", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    type("A1");
    await workspace.handleEvent({ type: "save-now" });
    expect(platform.text("a.md")).toBe("A1");
    expect(prompts.asked).toEqual([]);
  });

  it("marks a document deleted on disk and recreates it only after asking", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.externalDelete("a.md");
    await workspace.handleEvent({ type: "doc-removed", path: "a.md" });
    expect(workspace.active.value?.deleted.value).toBe(true);

    prompts.recreateAnswer = false;
    type("still here");
    await afterAutosave();
    expect(platform.text("a.md")).toBeUndefined();

    prompts.recreateAnswer = true;
    const doc = workspace.active.value;
    if (doc) doc.recreateDeclined = false;
    type("still here!");
    await afterAutosave();
    expect(prompts.asked).toEqual(["recreate", "recreate"]);
    expect(platform.text("a.md")).toBe("still here!");
    expect(workspace.active.value?.deleted.value).toBe(false);
  });
});

describe("a case-only rename by another program", () => {
  it("renames the tab, and later saves keep the new name", async () => {
    const { workspace, platform, location, type } = await startWorkspace({ "Notes.md": "N" });
    await workspace.open("Notes.md");
    const file = platform.files.get("Notes.md");
    platform.externalDelete("Notes.md");
    if (file) platform.files.set("notes.md", file);
    await workspace.handleEvent({ type: "doc-renamed", from: "Notes.md", to: "notes.md" });
    expect(workspace.active.value?.path.value).toBe("notes.md");
    expect(location.title).toBe("notes.md");
    expect(location.param).toBe("notes.md");
    expect(workspace.files.value).toEqual(["notes.md"]);
    type("N2");
    await afterAutosave();
    expect(platform.writes.map((write) => write.path)).toEqual(["notes.md"]);
  });

  it("renames the document of a file workspace", async () => {
    const { workspace, location } = await startWorkspace(
      { "Notes.md": "N" },
      { info: { kind: "file", location: "/x/Notes.md", file: "Notes.md" } },
    );
    await workspace.handleEvent({ type: "doc-renamed", from: "Notes.md", to: "notes.md" });
    expect(workspace.info.value).toEqual({
      kind: "file",
      location: "/x/notes.md",
      file: "notes.md",
    });
    expect(location.title).toBe("notes.md");
  });
});

describe("tabs", () => {
  it("closing the active tab activates the right neighbour, then the left one", async () => {
    const { workspace } = await startWorkspace({ "a.md": "", "b.md": "", "c.md": "" });
    for (const path of ["a.md", "b.md", "c.md"]) await workspace.open(path);
    const b = workspace.find("b.md");
    if (b) await workspace.activate(b);
    if (b) await workspace.close(b);
    expect(workspace.active.value?.path.value).toBe("c.md");
    const c = workspace.find("c.md");
    if (c) await workspace.close(c);
    expect(workspace.active.value?.path.value).toBe("a.md");
  });

  it("closing the last tab shows the empty state", async () => {
    const { workspace, status, location } = await startWorkspace({ "a.md": "" });
    await workspace.open("a.md");
    const a = workspace.active.value;
    if (a) await workspace.close(a);
    expect(workspace.active.value).toBeNull();
    expect(status.text).toBe("Select a file");
    expect(location.title).toBe("Markdown-OS");
    expect(location.param).toBeNull();
  });

  it("asks before closing a dirty tab and honours each answer", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    const a = workspace.active.value;
    if (!a) throw new Error("not open");

    type("edit");
    prompts.closeAnswer = "cancel";
    expect(await workspace.close(a)).toBe(false);
    expect(workspace.tabs.value).toHaveLength(1);

    prompts.closeAnswer = "discard";
    expect(await workspace.close(a)).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(platform.text("a.md")).toBe("A");

    await workspace.open("a.md");
    type("kept");
    prompts.closeAnswer = "save";
    expect(await workspace.close(workspace.active.value ?? a)).toBe(true);
    expect(platform.text("a.md")).toBe("kept");
  });

  it("cycles through tabs with wrap-around", async () => {
    const { workspace } = await startWorkspace({ "a.md": "", "b.md": "" });
    await workspace.open("a.md");
    await workspace.open("b.md");
    await workspace.cycle(1);
    expect(workspace.active.value?.path.value).toBe("a.md");
    await workspace.cycle(-1);
    expect(workspace.active.value?.path.value).toBe("b.md");
  });
});

describe("file operations", () => {
  it("renaming a folder moves its open tabs, and later saves go to the new path", async () => {
    const { workspace, platform, location, type } = await startWorkspace({ "notes/a.md": "A" });
    await workspace.open("notes/a.md");
    type("A1");
    await workspace.rename("notes", "archive", false);
    expect(platform.text("archive/a.md")).toBe("A1");
    expect(workspace.active.value?.path.value).toBe("archive/a.md");
    expect(location.param).toBe("archive/a.md");
    type("A2");
    await afterAutosave();
    expect(platform.text("archive/a.md")).toBe("A2");
    expect(platform.files.has("notes/a.md")).toBe(false);
  });

  it("refuses a file rename without a markdown extension", async () => {
    const { workspace, platform, prompts } = await startWorkspace({ "a.md": "" });
    await workspace.rename("a.md", "a.txt", true);
    expect(platform.files.has("a.md")).toBe(true);
    expect(prompts.errors).toEqual([
      "Could not rename: Markdown files must end with .md or .markdown.",
    ]);
  });

  it("shows the platform's error when the destination exists", async () => {
    const { workspace, prompts } = await startWorkspace({ "a.md": "", "b.md": "" });
    await workspace.rename("a.md", "b.md", true);
    expect(prompts.errors).toEqual(["Could not rename: Destination already exists: b.md"]);
  });

  it("deleting a file closes its tab without asking about unsaved edits", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    type("dirty");
    await workspace.remove("a.md");
    await vi.advanceTimersByTimeAsync(3000);
    expect(workspace.tabs.value).toEqual([]);
    expect(prompts.asked).toEqual([]);
    expect(platform.files.has("a.md")).toBe(false);
  });

  it("creates a file with .md appended, in nested folders, and opens it", async () => {
    const { workspace, platform } = await startWorkspace({});
    await workspace.createFile("ideas/today");
    expect(platform.text("ideas/today.md")).toBe("");
    expect(workspace.active.value?.path.value).toBe("ideas/today.md");
    expect(workspace.files.value).toEqual(["ideas/today.md"]);
  });

  it("refuses a new file name that is only dots, instead of creating ..md", async () => {
    const { workspace, platform, prompts } = await startWorkspace({});
    for (const name of [".", "..", ".md", "notes/."]) await workspace.createFile(name);
    expect([...platform.files.keys()]).toEqual([]);
    expect(prompts.errors).toHaveLength(4);
    await workspace.createFile(".hidden");
    expect(platform.text(".hidden.md")).toBe("");
  });

  it("imports markdown files, asks before replacing one, and skips the rest", async () => {
    const { workspace, platform, prompts, status } = await startWorkspace({ "a.md": "old" });
    prompts.replaceAnswer = false;
    await workspace.importFiles([
      new File(["new"], "a.md"),
      new File(["fresh"], "b.markdown"),
      new File(["x"], "image.png"),
    ]);
    expect(prompts.asked).toEqual(["replace"]);
    expect(platform.text("a.md")).toBe("old");
    expect(platform.text("b.markdown")).toBe("fresh");
    expect(platform.files.has("image.png")).toBe(false);
    expect(workspace.active.value?.path.value).toBe("b.markdown");
    expect(status.text).toBe("Markdown imported");
  });

  it("with one file open, an imported file replaces its text once confirmed", async () => {
    const file = { info: { kind: "file", location: "/x/notes.md", file: "notes.md" } } as const;
    const { workspace, platform, prompts, editor } = await startWorkspace(
      { "notes.md": "old" },
      file,
    );
    await workspace.importFiles([new File(["new"], "dropped.md")]);
    expect(prompts.asked).toEqual(["replace open"]);
    expect(platform.text("notes.md")).toBe("old");

    prompts.replaceAnswer = true;
    await workspace.importFiles([new File(["new"], "dropped.md")]);
    expect(platform.text("notes.md")).toBe("new");
    expect(platform.files.has("dropped.md")).toBe(false);
    const session = workspace.active.value?.session;
    expect(session && (await editor.markdown(session))).toBe("new");
  });
});

describe("leaving a workspace", () => {
  it("saves pending edits before switching workspace", async () => {
    const { workspace, platform, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    type("A1");
    await workspace.switchTo(async () => ({
      workspace: { kind: "empty", location: null, file: null },
      files: null,
      doc: null,
      appVersion: "2",
      os: "macos",
    }));
    expect(platform.text("a.md")).toBe("A1");
    expect(workspace.info.value.kind).toBe("empty");
    expect(workspace.tabs.value).toEqual([]);
  });

  it("opens files that arrive together one after another, ending with the last", async () => {
    const { workspace } = await startWorkspace({ "a.md": "A" });
    const opened: string[] = [];
    const bootOf = (file: string): Boot => ({
      workspace: { kind: "file", location: `/docs/${file}`, file },
      files: null,
      doc: { path: file, text: file, revision: file },
      appVersion: "2",
      os: "macos",
    });
    const slowly = (file: string, ms: number) => async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      opened.push(file);
      return bootOf(file);
    };
    const both = Promise.all([
      workspace.switchTo(slowly("b.md", 30)),
      workspace.switchTo(slowly("c.md", 0)),
    ]);
    await vi.runAllTimersAsync();
    await both;
    expect(opened).toEqual(["b.md", "c.md"]);
    expect(workspace.info.value.file).toBe("c.md");
    expect(workspace.active.value?.path.value).toBe("c.md");
  });

  it("answers a quit request: quit once saved, stay when the user keeps unsaved edits", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    const finishClose = vi.fn();
    Object.assign(platform, { finishClose });
    await workspace.open("a.md");
    type("A1");
    await workspace.handleEvent({ type: "close-requested" });
    expect(platform.text("a.md")).toBe("A1");
    expect(finishClose).toHaveBeenLastCalledWith(true);

    platform.failWrites = new PlatformError("io", "disk full");
    type("A2");
    await workspace.handleEvent({ type: "close-requested" });
    expect(prompts.asked).toEqual(["leave"]);
    expect(finishClose).toHaveBeenLastCalledWith(false);
  });

  it("stays when edits cannot be saved and the user does not give them up", async () => {
    const { workspace, platform, prompts, type } = await startWorkspace({ "a.md": "A" });
    await workspace.open("a.md");
    platform.failWrites = new PlatformError("io", "disk full");
    type("A1");
    const next = vi.fn(async () => null);
    await workspace.switchTo(next);
    expect(prompts.asked).toEqual(["leave"]);
    expect(next).not.toHaveBeenCalled();
    expect(workspace.tabs.value).toHaveLength(1);
  });
});
