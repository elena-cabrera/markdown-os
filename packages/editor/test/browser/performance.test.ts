import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { clickAfter, type Harness, nextFrame, setup } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

/** A realistic document of about `bytes` bytes: headings, prose, lists, code and tables. */
function sample(bytes: number): string {
  const parts: string[] = [];
  let size = 0;
  for (let s = 1; size < bytes; s++) {
    const section = [
      `## Section ${s}`,
      `Some **bold** text, a [link](https://example.com/${s}), \`inline code\` and *emphasis* in section ${s}. `.repeat(
        3,
      ),
      `- first item ${s}\n- second item with **bold**\n- [ ] a task`,
      `Another paragraph that goes on for a while so that lines wrap in the editor, number ${s}.`,
    ];
    if (s % 10 === 0) section.push("```js\nconst x = 1;\nfunction f(a) {\n  return a + x;\n}\n```");
    if (s % 25 === 0) section.push("| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |");
    const text = section.join("\n\n");
    parts.push(text);
    size += text.length + 2;
  }
  return `${parts.join("\n\n")}\n`;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

describe("performance", () => {
  it("opens a 100 KB document in under 150 ms", async () => {
    const text = sample(100_000);
    h = setup("");
    await nextFrame();
    const times: number[] = [];
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      const session = h.editor.createSession(text);
      h.editor.show(session);
      // Force style and layout so the cost of rendering the visible part is included.
      h.mount.getBoundingClientRect();
      void h.dom().offsetHeight;
      times.push(performance.now() - start);
      h.editor.show(null);
      await nextFrame();
    }
    console.info(
      `open 100 KB: median ${median(times).toFixed(1)} ms, runs ${times.map((t) => t.toFixed(1)).join(", ")}`,
    );
    expect(median(times)).toBeLessThan(150);
  });

  it("a keystroke in a 1 MB document costs under 8 ms of script", async () => {
    const text = sample(1_000_000);
    const open = performance.now();
    h = setup(text);
    void h.dom().offsetHeight;
    console.info(`open 1 MB: ${(performance.now() - open).toFixed(0)} ms, ${text.length} chars`);
    const middle = h.editor.headings()[500];
    if (!middle) throw new Error("no heading");
    h.editor.scrollToHeading(middle);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await clickAfter(h, `in section 501. Some`);

    // Script time of a keystroke: the key handlers up to `beforeinput`, then from `input` (the
    // browser has inserted the text) until the transaction is applied and the view, plugins and
    // listeners are updated (`change`). The browser's own text insertion is left out.
    const mark: Record<string, number> = {};
    const at = (name: string) => () => {
      mark[name] = performance.now();
    };
    const listeners = [
      ["keydown", at("key")],
      ["beforeinput", at("before")],
      ["input", at("input")],
    ] as const;
    for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
    const times: number[] = [];
    const totals: number[] = [];
    const off = h.editor.on("change", () => {
      const end = performance.now();
      const { key = end, before = end, input = end } = mark;
      times.push(before - key + (end - input));
      totals.push(end - key);
    });
    for (let i = 0; i < 30; i++) {
      await userEvent.keyboard("x");
      await nextFrame();
    }
    off();
    for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
    console.info(
      `keystroke 1 MB: script median ${median(times).toFixed(2)} ms (max ${Math.max(...times).toFixed(2)}), keydown to applied median ${median(totals).toFixed(2)} ms`,
    );
    expect(times).toHaveLength(30);
    expect(await h.editor.markdown(h.session)).toContain("x".repeat(30));
    expect(median(times)).toBeLessThan(8);
  });
});
