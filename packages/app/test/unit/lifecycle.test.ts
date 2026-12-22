import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Platform } from "../../src/platform/types.ts";
import type { Workspace } from "../../src/state/workspace.ts";
import { installLifecycle } from "../../src/ui/lifecycle.ts";

let flushes: number;
const workspace = {
  flushAll: async () => {
    flushes++;
    return true;
  },
  hasUnsaved: () => false,
} as unknown as Workspace;
const desktop = { kind: "desktop" } as Platform;

beforeEach(() => {
  flushes = 0;
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
});
afterEach(() => vi.unstubAllGlobals());

it("saves pending edits when the window loses focus", () => {
  installLifecycle({ platform: desktop, workspace }, new AbortController().signal);
  window.dispatchEvent(new Event("blur"));
  expect(flushes).toBe(1);
});

it("saves pending edits when the page is hidden, not when it is shown", () => {
  installLifecycle({ platform: desktop, workspace }, new AbortController().signal);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(flushes).toBe(0);
  Object.assign(document, { visibilityState: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("pagehide"));
  expect(flushes).toBe(2);
});

it("stops listening once aborted", () => {
  const controller = new AbortController();
  installLifecycle({ platform: desktop, workspace }, controller.signal);
  controller.abort();
  window.dispatchEvent(new Event("blur"));
  expect(flushes).toBe(0);
});
