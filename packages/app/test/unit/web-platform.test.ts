import { IDBFactory } from "fake-indexeddb";
import { beforeAll, describe, expect, it } from "vitest";
import { PlatformError, type PlatformEvent } from "../../src/platform/types.ts";
import { WebPlatform } from "../../src/platform/web.ts";

beforeAll(() => {
  Object.assign(globalThis, { __APP_VERSION__: "2.0.0-test" });
});

function platform(factory: IDBFactory): WebPlatform {
  return new WebPlatform(factory);
}

/** Writes records the way v1's storage-backend.js did. */
function seedV1(factory: IDBFactory, records: Record<string, unknown>[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open("markdown-os-web", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files", { keyPath: "path" });
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("files", "readwrite");
      for (const record of records) tx.objectStore("files").put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

function readRaw(factory: IDBFactory, path: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const request = factory.open("markdown-os-web", 1);
    request.onsuccess = () => {
      const get = request.result.transaction("files").objectStore("files").get(path);
      get.onsuccess = () => {
        request.result.close();
        resolve(get.result);
      };
    };
  });
}

async function rejectsWith(promise: Promise<unknown>, code: string, message?: string) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(PlatformError);
  expect((error as PlatformError).code).toBe(code);
  if (message) expect((error as PlatformError).message).toBe(message);
}

describe("WebPlatform", () => {
  it("opens a database written by v1 without seeding or losing anything", async () => {
    const factory = new IDBFactory();
    await seedV1(factory, [
      {
        path: "notes/todo.md",
        content: "- [ ] ship\n![x](data:image/png;base64,AAAA)\n",
        updatedAt: "2025-03-01T10:00:00.000Z",
        storageStatus: "browser",
        readOnly: false,
        legacyField: 7,
      },
      {
        path: "Readme.md",
        content: "# Hi\n",
        updatedAt: "2025-03-02T10:00:00.000Z",
        storageStatus: "browser-copy",
        readOnly: false,
      },
    ]);
    const web = platform(factory);
    const boot = await web.boot();
    expect(boot.workspace.kind).toBe("browser");
    expect(boot.files).toEqual(["notes/todo.md", "Readme.md"]);

    const doc = await web.readDoc("notes/todo.md");
    expect(doc.text).toBe("- [ ] ship\n![x](data:image/png;base64,AAAA)\n");
    expect(doc.revision).toBe("2025-03-01T10:00:00.000Z");

    await web.writeDoc("notes/todo.md", "- [x] ship\n", doc.revision);
    const raw = await readRaw(factory, "notes/todo.md");
    expect(raw).toMatchObject({
      content: "- [x] ship\n",
      legacyField: 7,
      storageStatus: "browser",
      readOnly: false,
    });
  });

  it("seeds Welcome.md into an empty database", async () => {
    const web = platform(new IDBFactory());
    const boot = await web.boot();
    expect(boot.files).toEqual(["Welcome.md"]);
    const welcome = await web.readDoc("Welcome.md");
    expect(welcome.text.startsWith("# Welcome to Markdown-OS Web\n\nThis free web workspace")).toBe(
      true,
    );
    expect(
      welcome.text.endsWith(
        "Your local CLI and desktop app still save directly to your filesystem.\n",
      ),
    ).toBe(true);
  });

  it("re-seeds Welcome.md on the next load after every file was deleted", async () => {
    const factory = new IDBFactory();
    const first = platform(factory);
    await first.boot();
    await first.deleteDoc("Welcome.md");
    expect(await first.listFiles()).toEqual([]);
    expect((await platform(factory).boot()).files).toEqual(["Welcome.md"]);
  });

  it("fails with conflict when the record changed since the base revision", async () => {
    const web = platform(new IDBFactory());
    await web.boot();
    const doc = await web.readDoc("Welcome.md");
    const next = await web.writeDoc("Welcome.md", "mine", doc.revision);
    expect(next).not.toBe(doc.revision);
    await rejectsWith(web.writeDoc("Welcome.md", "stale", doc.revision), "conflict");
    expect((await web.readDoc("Welcome.md")).text).toBe("mine");
    await web.writeDoc("Welcome.md", "forced", null);
    expect((await web.readDoc("Welcome.md")).text).toBe("forced");
  });

  it("gives every write a new revision even within the same millisecond", async () => {
    const web = platform(new IDBFactory());
    await web.boot();
    const revisions = new Set<string>();
    let revision = (await web.readDoc("Welcome.md")).revision;
    for (let i = 0; i < 5; i++) {
      revision = await web.writeDoc("Welcome.md", `v${i}`, revision);
      revisions.add(revision);
    }
    expect(revisions.size).toBe(5);
  });

  it("validates new paths like v1", async () => {
    const web = platform(new IDBFactory());
    await web.boot();
    await rejectsWith(
      web.createDoc("../x.md", ""),
      "invalid-path",
      "Path must stay inside the web workspace.",
    );
    await rejectsWith(web.createDoc("notes.txt", ""), "invalid-path");
    await rejectsWith(web.createDoc("Welcome.md", ""), "exists", "File already exists: Welcome.md");
    const created = await web.createDoc("a\\\\b//c.md", "x");
    expect(created.path).toBe("a/b/c.md");
    expect(await web.listFiles()).toEqual(["a/b/c.md", "Welcome.md"]);
  });

  it("renames folders with everything under them", async () => {
    const web = platform(new IDBFactory());
    await web.boot();
    await web.createDoc("notes/a.md", "A");
    await web.createDoc("notes/sub/b.md", "B");
    await web.rename("notes", "archive");
    expect(await web.listFiles()).toEqual(["archive/sub/b.md", "archive/a.md", "Welcome.md"]);
    expect((await web.readDoc("archive/sub/b.md")).text).toBe("B");
  });

  it("keeps revisions across a rename, so a tab saves to the new path without a conflict", async () => {
    const web = platform(new IDBFactory());
    await web.boot();
    const file = await web.createDoc("A.md", "A");
    const nested = await web.createDoc("alpha/y.MD", "Y");
    await web.rename("A.md", "Aa.md");
    await web.rename("alpha", "beta");
    await web.writeDoc("Aa.md", "A2", file.revision);
    await web.writeDoc("beta/y.MD", "Y2", nested.revision);
    expect((await web.readDoc("beta/y.MD")).text).toBe("Y2");
  });

  it("refuses renames that hide a file or overwrite another", async () => {
    const web = platform(new IDBFactory());
    await web.boot();
    await web.createDoc("B.md", "");
    await rejectsWith(web.rename("B.md", "B.txt"), "invalid-path");
    await rejectsWith(
      web.rename("B.md", "Welcome.md"),
      "exists",
      "Destination already exists: Welcome.md",
    );
    await web.rename("B.md", "b.md");
    expect(await web.listFiles()).toContain("b.md");
  });

  it("embeds images as data: URLs", async () => {
    const web = platform(new IDBFactory());
    const src = await web.saveImage(
      "a.md",
      "x.png",
      new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    );
    expect(src).toBe("data:image/png;base64,AQID");
    expect(web.imageUrl("a.md", src)).toBe(src);
  });

  it("tells other tabs about changes", async () => {
    const factory = new IDBFactory();
    const writer = platform(factory);
    const reader = platform(factory);
    const events: PlatformEvent[] = [];
    reader.subscribe((event) => events.push(event));
    await writer.boot();
    const doc = await writer.readDoc("Welcome.md");
    await writer.writeDoc("Welcome.md", "changed", doc.revision);
    await writer.createDoc("new.md", "");
    await writer.deleteDoc("new.md");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual([
      { type: "doc-changed", path: "Welcome.md" },
      { type: "files-changed" },
      { type: "doc-removed", path: "new.md" },
      { type: "files-changed" },
    ]);
  });
});
