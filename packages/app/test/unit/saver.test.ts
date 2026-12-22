import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Saver } from "../../src/state/saver.ts";

/** A document whose edits are numbered; a write saves the edits made before it started. */
function target() {
  const state = { edits: 0, saved: 0, writes: 0, inFlight: 0, maxInFlight: 0 };
  const release: (() => void)[] = [];
  const slow = { enabled: false };
  return {
    state,
    slow,
    release,
    edit() {
      state.edits++;
    },
    isDirty: () => state.edits > state.saved,
    async write() {
      const upTo = state.edits;
      state.inFlight++;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      if (slow.enabled) await new Promise<void>((resolve) => release.push(resolve));
      state.writes++;
      state.saved = upTo;
      state.inFlight--;
    },
  };
}

describe("Saver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes once, 400 ms after the last edit", async () => {
    const t = target();
    const saver = new Saver(t);
    t.edit();
    saver.edited();
    await vi.advanceTimersByTimeAsync(300);
    saver.edited();
    await vi.advanceTimersByTimeAsync(300);
    expect(t.state.writes).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(t.state.writes).toBe(1);
  });

  it("writes after 1 s even while the user keeps typing", async () => {
    const t = target();
    const saver = new Saver(t);
    for (let elapsed = 0; elapsed < 1000; elapsed += 100) {
      t.edit();
      saver.edited();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(t.state.writes).toBe(1);
  });

  it("sets no timer per keystroke", async () => {
    const t = target();
    const saver = new Saver(t);
    const timers = vi.spyOn(globalThis, "setTimeout");
    for (let key = 0; key < 50; key++) {
      t.edit();
      saver.edited();
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(timers.mock.calls.length).toBeLessThanOrEqual(5);
    timers.mockRestore();
  });

  it("never has two writes in flight and saves edits made during a write", async () => {
    const t = target();
    t.slow.enabled = true;
    const saver = new Saver(t);
    t.edit();
    saver.edited();
    await vi.advanceTimersByTimeAsync(400);
    expect(t.state.inFlight).toBe(1);

    t.edit();
    saver.edited();
    await vi.advanceTimersByTimeAsync(400);
    expect(t.state.maxInFlight).toBe(1);

    t.release.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.state.writes).toBe(1);
    expect(t.state.inFlight).toBe(1);
    t.release.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.state.writes).toBe(2);
    expect(t.isDirty()).toBe(false);
    expect(t.state.maxInFlight).toBe(1);
  });

  it("flush writes immediately and reports a clean document", async () => {
    const t = target();
    const saver = new Saver(t);
    t.edit();
    saver.edited();
    await expect(saver.flush()).resolves.toBe(true);
    expect(t.state.writes).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.state.writes).toBe(1);
  });

  it("flush does not write a clean document", async () => {
    const t = target();
    await expect(new Saver(t).flush()).resolves.toBe(true);
    expect(t.state.writes).toBe(0);
  });

  it("flush waits for the write in flight", async () => {
    const t = target();
    t.slow.enabled = true;
    const saver = new Saver(t);
    t.edit();
    saver.edited();
    await vi.advanceTimersByTimeAsync(400);
    let flushed = false;
    void saver.flush().then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(false);
    t.release.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(true);
  });

  it("reports a document that stays dirty after a failed write", async () => {
    const saver = new Saver({ isDirty: () => true, write: async () => {} });
    await expect(saver.flush()).resolves.toBe(false);
  });

  it("cancel drops the scheduled write", async () => {
    const t = target();
    const saver = new Saver(t);
    t.edit();
    saver.edited();
    saver.cancel();
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.state.writes).toBe(0);
  });
});
