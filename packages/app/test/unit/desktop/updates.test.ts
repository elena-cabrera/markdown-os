import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkForUpdate, isNewer } from "../../../src/platform/desktop/updates.ts";

const MINUTE = 60 * 1000;
const release = {
  version: "2.1.0",
  url: "https://github.com/elena-cabrera/markdown-os/releases/tag/v2.1.0",
};

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("update check", () => {
  it("compares versions numerically", () => {
    expect(isNewer("2.10.0", "2.9.9")).toBe(true);
    expect(isNewer("2.0.0", "2.0.0")).toBe(false);
    expect(isNewer("1.9.0", "2.0.0")).toBe(false);
    expect(isNewer("2.0.1-beta", "2.0.0")).toBe(true);
    expect(isNewer("latest", "2.0.0")).toBe(false);
  });

  it("remembers the answer for ten minutes only", async () => {
    const fetchLatest = vi.fn(async () => release);
    expect(await checkForUpdate("2.0.0", fetchLatest, 1_000)).toEqual(release);
    expect(await checkForUpdate("2.0.0", fetchLatest, 1_000 + 10 * MINUTE - 1)).toEqual(release);
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    await checkForUpdate("2.0.0", fetchLatest, 1_000 + 10 * MINUTE);
    expect(fetchLatest).toHaveBeenCalledTimes(2);
  });

  it("finds a release published after the last check", async () => {
    const running = { ...release, version: "2.0.0" };
    expect(await checkForUpdate("2.0.0", async () => running, 0)).toBeNull();
    expect(await checkForUpdate("2.0.0", async () => release, 10 * MINUTE)).toEqual(release);
  });

  it("reports nothing when the running version is current", async () => {
    expect(await checkForUpdate("2.1.0", async () => release, 0)).toBeNull();
  });

  it("is silent when the request fails", async () => {
    const failing = async () => {
      throw new TypeError("offline");
    };
    expect(await checkForUpdate("2.0.0", failing, 0)).toBeNull();
    // Asks again the next time, however soon that is.
    expect(await checkForUpdate("2.0.0", async () => release, 1)).toEqual(release);
  });
});
