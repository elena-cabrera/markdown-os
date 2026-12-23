import { afterEach, describe, expect, it } from "vitest";
import { clickAfter, type Harness, setup, type, waitFor } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

const saved = () => h.editor.markdown(h.session);

describe("typing beside formatting keeps it as it was written", () => {
  const NOTE = "\n\n[r]: /u";
  it.each([
    [`**see [docs][r]** end${NOTE}`, "docs", `**see [docs][r]x y** end${NOTE}`],
    [`**[docs][r]** end${NOTE}`, "docs", `**[docs][r]x y** end${NOTE}`],
    [`[docs][r] end${NOTE}`, "docs", `[docs][r]x y end${NOTE}`],
    ["__see [docs](/u 't') ok__ end", "docs", "__see [docs](/u 't')x y ok__ end"],
    ["**see <https://e.com> ok** end", "e.com", "**see <https://e.com>x y ok** end"],
    ["~~<u>see [docs](</u>)</u>~~ end", "docs", "~~<u>see [docs](</u>)x y</u>~~ end"],
    ["_see __ab___ end", "ab", "_see __abx y___ end"],
    ["**see <kbd>ab</kbd>** end", "ab", "**see <kbd>abx y</kbd>** end"],
    ["**see ``ab``** end", "ab", "**see ``abx y``** end"],
  ])("%j", async (source, at, expected) => {
    h = setup(source);
    await clickAfter(h, at);
    await type("x y");
    expect(await saved()).toBe(expected);
  });

  it("when the browser makes the link again, as WebKit does composing text after it", async () => {
    h = setup(`__see [docs][r]__ end${NOTE}`);
    await clickAfter(h, "docs");
    const link = h.dom().querySelector("a") as HTMLElement;
    const bold = document.createElement("strong");
    bold.append(link.cloneNode(true), "\u00e1");
    link.replaceWith(bold);
    getSelection()?.collapse(bold.lastChild, 1);
    await waitFor(() => h.doc().textContent.includes("docs\u00e1"));
    expect(await saved()).toBe(`__see [docs][r]\u00e1__ end${NOTE}`);
  });

  it("when the browser moves its element", async () => {
    h = setup("one _two_ <kbd>k</kbd> three");
    await clickAfter(h, "three");
    const text = h.dom().querySelector("p") as HTMLElement;
    text.append(text.querySelector("kbd") as HTMLElement, text.querySelector("em") as HTMLElement);
    await waitFor(() => h.doc().textContent.endsWith("ktwo"));
    expect(await saved()).toBe("one   three<kbd>k</kbd>_two_");
  });
});
