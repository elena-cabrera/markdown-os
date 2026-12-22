import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import createPlatform from "../../../src/platform/cli.ts";
import type { Boot, PlatformEvent } from "../../../src/platform/types.ts";
import { PlatformError } from "../../../src/platform/types.ts";

const web = vi.hoisted(() => ({ platform: { kind: "web" } }));
vi.mock("../../../src/platform/web.ts", () => ({ default: () => web.platform }));

const folderBoot: Boot = {
  workspace: { kind: "folder", location: "/notes", file: null },
  files: ["a.md"],
  doc: null,
  appVersion: "2.0.0",
  os: "macos",
};

class FakeEventSource {
  static last: FakeEventSource | null = null;
  readonly url: string;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.last = this;
  }
  close() {
    this.closed = true;
  }
}

interface Call {
  url: string;
  init: RequestInit;
}

/** Answers every request with `reply` and records it. */
function server(reply: (url: string) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return reply(url);
    }),
  );
  return calls;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function failure(promise: Promise<unknown>): Promise<PlatformError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(PlatformError);
  return error as PlatformError;
}

function stream(): FakeEventSource {
  const source = FakeEventSource.last;
  if (!source) throw new Error("no EventSource was opened");
  return source;
}

let windowOpen: ReturnType<typeof vi.fn>;

beforeEach(() => {
  windowOpen = vi.fn();
  FakeEventSource.last = null;
  vi.stubGlobal("window", { __MDOS_BOOT__: folderBoot, open: windowOpen, print: vi.fn() });
  vi.stubGlobal("document", { title: "Markdown-OS" });
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("boot", () => {
  it("comes from the payload inlined by the server, without a request", async () => {
    const calls = server(() => json(200, {}));
    const platform = await createPlatform();
    expect(platform.kind).toBe("cli");
    expect(await platform.boot()).toEqual(folderBoot);
    expect(calls).toHaveLength(0);
  });

  it("fails clearly when the page has no payload", async () => {
    vi.stubGlobal("window", {});
    await expect(createPlatform()).rejects.toThrow(/printed in the terminal/);
  });
});

describe("documents", () => {
  it("writes with the base revision and returns the new one", async () => {
    const calls = server(() => json(200, { revision: "r2" }));
    const revision = await (await createPlatform()).writeDoc("a b.md", "text\r\n", "r1");
    expect(revision).toBe("r2");
    const [call] = calls;
    expect(call?.url).toBe("/api/doc");
    expect(call?.init.method).toBe("PUT");
    expect(call?.init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(call?.init.body))).toEqual({
      path: "a b.md",
      text: "text\r\n",
      baseRevision: "r1",
    });
  });

  it("encodes paths in query strings", async () => {
    const calls = server(() => json(200, { path: "x", text: "", revision: "r" }));
    await (await createPlatform()).readDoc("notes/a&b #1.md");
    expect(calls[0]?.url).toBe("/api/doc?path=notes%2Fa%26b+%231.md");
  });

  it("resolves empty answers to undefined", async () => {
    const calls = server(() => new Response(null, { status: 204 }));
    await expect((await createPlatform()).deleteDoc("a.md")).resolves.toBeUndefined();
    expect(calls[0]?.init.method).toBe("DELETE");
    await expect((await createPlatform()).rename("a.md", "b.md")).resolves.toBeUndefined();
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ from: "a.md", to: "b.md" });
  });
});

describe("errors", () => {
  it("keep the code and message the server sent", async () => {
    server(() =>
      json(409, { code: "conflict", message: "a.md changed on disk since it was read." }),
    );
    const error = await failure((await createPlatform()).writeDoc("a.md", "x", "r1"));
    expect(error.code).toBe("conflict");
    expect(error.message).toBe("a.md changed on disk since it was read.");
  });

  it("are derived from the status when the body is not ours", async () => {
    server(() => new Response("Payload Too Large", { status: 413 }));
    expect(
      (await failure((await createPlatform()).saveImage("a.md", "x.png", new Blob(["x"])))).code,
    ).toBe("too-large");
    server(() => new Response("Forbidden", { status: 403 }));
    const forbidden = await failure((await createPlatform()).listFiles());
    expect(forbidden.code).toBe("io");
    expect(forbidden.message).toMatch(/link printed in the terminal/);
  });

  it("say when the server is gone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const error = await failure((await createPlatform()).listFiles());
    expect(error.code).toBe("io");
    expect(error.message).toMatch(/still running/);
  });
});

describe("images", () => {
  it("are uploaded as raw bytes with their type", async () => {
    const calls = server(() => json(200, { src: "../images/shot-1.png" }));
    const data = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    const src = await (await createPlatform()).saveImage("docs/a.md", "shot.png", data);
    expect(src).toBe("../images/shot-1.png");
    expect(calls[0]?.url).toBe("/api/image?doc=docs%2Fa.md&name=shot.png");
    expect(calls[0]?.init.headers).toEqual({ "Content-Type": "image/png" });
    expect(calls[0]?.init.body).toBe(data);
  });

  it("are displayed through the server unless the source is a URL", async () => {
    const platform = await createPlatform();
    expect(platform.imageUrl("docs/a.md", "../images/x 1.png")).toBe(
      "/api/image?doc=docs%2Fa.md&src=..%2Fimages%2Fx+1.png",
    );
    expect(platform.imageUrl("a.md", "https://example.com/x.png")).toBe(
      "https://example.com/x.png",
    );
    expect(platform.imageUrl("a.md", "data:image/png;base64,AAAA")).toBe(
      "data:image/png;base64,AAAA",
    );
    expect(platform.imageUrl("a.md", "javascript:alert(1)")).toBe("");
  });
});

describe("external links", () => {
  it("open only web and mail addresses, in a new tab", async () => {
    const platform = await createPlatform();
    platform.openExternal("https://example.com");
    platform.openExternal("mailto:someone@example.com");
    platform.openExternal("javascript:alert(1)");
    platform.openExternal("file:///etc/passwd");
    expect(windowOpen.mock.calls).toEqual([
      ["https://example.com", "_blank", "noopener,noreferrer"],
      ["mailto:someone@example.com", "_blank", "noopener,noreferrer"],
    ]);
  });
});

describe("live events", () => {
  it("reach every listener from one stream", async () => {
    const platform = await createPlatform();
    const first: PlatformEvent[] = [];
    const second: PlatformEvent[] = [];
    platform.subscribe((event) => first.push(event));
    platform.subscribe((event) => second.push(event));
    const source = stream();
    expect(source.url).toBe("/events");
    source.onmessage?.({ data: JSON.stringify({ type: "doc-changed", path: "a.md" }) });
    source.onmessage?.({ data: "not json" });
    source.onmessage?.({ data: JSON.stringify({ type: "menu", command: "open" }) });
    source.onmessage?.({ data: JSON.stringify({ type: "files-changed" }) });
    const expected = [{ type: "doc-changed", path: "a.md" }, { type: "files-changed" }];
    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
  });

  it("report losing the connection and getting it back, once each", async () => {
    const events: PlatformEvent[] = [];
    (await createPlatform()).subscribe((event) => events.push(event));
    const source = stream();
    source.onopen?.();
    source.onerror?.();
    source.onerror?.();
    source.onopen?.();
    expect(events).toEqual([
      { type: "connection", online: false },
      { type: "connection", online: true },
    ]);
  });

  it("re-check the documents in use after a reconnect, because events may have been missed", async () => {
    const calls = server((url) => {
      if (url === "/api/files") return json(200, ["a.md", "renamed/b.md"]);
      if (url.startsWith("/api/doc?")) {
        const path = new URLSearchParams(url.split("?")[1]).get("path");
        return json(200, { path, text: "", revision: "r" });
      }
      if (url === "/api/doc") return json(200, { path: "deleted.md", text: "", revision: "r" });
      return new Response(null, { status: 204 });
    });
    const platform = await createPlatform();
    const events: PlatformEvent[] = [];
    platform.subscribe((event) => events.push(event));
    const source = stream();
    source.onopen?.();
    await platform.readDoc("a.md");
    await platform.readDoc("dir/b.md");
    await platform.readDoc("gone.md");
    await platform.createDoc("deleted.md", "");
    await platform.rename("dir", "renamed");
    await platform.deleteDoc("deleted.md");
    calls.length = 0;
    source.onerror?.();
    source.onopen?.();
    await vi.waitFor(() => expect(events).toHaveLength(6));
    expect(calls.map((call) => call.url)).toEqual(["/api/files"]);
    expect(events.slice(0, 2)).toEqual([
      { type: "connection", online: false },
      { type: "connection", online: true },
    ]);
    expect(events.slice(2)).toEqual(
      expect.arrayContaining([
        { type: "doc-changed", path: "a.md" },
        { type: "doc-changed", path: "renamed/b.md" },
        { type: "doc-removed", path: "gone.md" },
        { type: "files-changed" },
      ]),
    );
  });

  it("follow a case-only rename made by another program", async () => {
    server((url) => {
      if (url === "/api/files") return json(200, ["notes.md"]);
      return json(200, { path: "Notes.md", text: "", revision: "r" });
    });
    const platform = await createPlatform();
    const events: PlatformEvent[] = [];
    platform.subscribe((event) => events.push(event));
    const source = stream();
    source.onopen?.();
    await platform.readDoc("Notes.md");
    const renamed = { type: "doc-renamed", from: "Notes.md", to: "notes.md" };
    source.onmessage?.({ data: JSON.stringify(renamed) });
    expect(events).toEqual([renamed]);
    source.onerror?.();
    source.onopen?.();
    await vi.waitFor(() => expect(events).toContainEqual({ type: "files-changed" }));
    expect(events).toContainEqual({ type: "doc-changed", path: "notes.md" });
    expect(events).not.toContainEqual({ type: "doc-removed", path: "Notes.md" });
  });

  it("include the document of the boot payload in the re-check", async () => {
    vi.stubGlobal("window", {
      __MDOS_BOOT__: { ...folderBoot, doc: { path: "a.md", text: "", revision: "r" } },
    });
    server(() => json(200, []));
    const events: PlatformEvent[] = [];
    (await createPlatform()).subscribe((event) => events.push(event));
    stream().onopen?.();
    stream().onerror?.();
    stream().onopen?.();
    await vi.waitFor(() => expect(events).toContainEqual({ type: "doc-removed", path: "a.md" }));
  });

  it("stop when the last listener leaves", async () => {
    const platform = await createPlatform();
    const stopFirst = platform.subscribe(() => {});
    const stopSecond = platform.subscribe(() => {});
    stopFirst();
    expect(stream().closed).toBe(false);
    stopSecond();
    expect(stream().closed).toBe(true);
  });
});

describe("markdown-os web", () => {
  it("hands a browser workspace to the browser-storage platform", async () => {
    vi.stubGlobal("window", {
      __MDOS_BOOT__: { ...folderBoot, workspace: { kind: "browser", location: null, file: null } },
    });
    const calls = server(() => json(200, {}));
    const platform = await createPlatform();
    expect(platform).toBe(web.platform);
    expect(calls).toHaveLength(0);
    expect(FakeEventSource.last).toBeNull();
  });
});
