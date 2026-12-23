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
    ["see [**docs**](/u) end", "docs", "see [**docs**](/u)**x y** end"],
    ["see [_docs_](/u) end", "docs", "see [_docs_](/u)_x y_ end"],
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

  it.each([
    ["<https://e.com> and [https://e.com](https://e.com) end", ""],
    ["[docs](https://e.com) and [docs][r] end", "\n\n[r]: https://e.com"],
    ["[docs](https://e.com) and [docs](https://e.com 'T') end", ""],
    ["[docs][r] and [docs](https://e.com) end", "\n\n[r]: https://e.com"],
  ])("when the browser makes again the first of two alike links: %j", async (text, notes) => {
    h = setup(text + notes);
    await clickAfter(h, "end");
    const link = h.dom().querySelector("a") as HTMLElement;
    const typed = document.createTextNode("\u00e1");
    link.replaceWith(link.cloneNode(true), typed);
    getSelection()?.collapse(typed, 1);
    await waitFor(() => h.doc().textContent.includes("\u00e1"));
    const [first, ...rest] = text.split(" and ");
    expect(await saved()).toBe(`${first}\u00e1 and ${rest.join(" and ")}${notes}`);
  });

  it("an address link made again with other text becomes an inline link", async () => {
    h = setup("see https://e.com end");
    await clickAfter(h, "end");
    const link = h.dom().querySelector("a") as HTMLElement;
    const copy = link.cloneNode(true) as HTMLElement;
    copy.textContent = "the site";
    link.replaceWith(copy, " more");
    getSelection()?.collapse(copy.firstChild, 3);
    await waitFor(() => h.doc().textContent.includes("more"));
    expect(await saved()).toBe("see [the site](https://e.com) more end");
  });

  it("a link made again inside a remade wrapper keeps its own syntax", async () => {
    h = setup(`[x](/u) __see [docs][r]__ end${NOTE}`);
    await clickAfter(h, "end");
    const link = h.dom().querySelectorAll("a")[1] as HTMLElement;
    const bold = document.createElement("strong");
    bold.append("see ", link.cloneNode(true), "\u00e1");
    h.dom().querySelector("strong")?.replaceWith(bold);
    link.remove();
    getSelection()?.collapse(bold.lastChild, 1);
    await waitFor(() => h.doc().textContent.includes("docs\u00e1"));
    expect(await saved()).toContain("see [docs][r]\u00e1");
  });

  it("a link moved by the browser into a new block keeps its own syntax", async () => {
    h = setup(`see [docs][r] end${NOTE}`);
    await clickAfter(h, "end");
    const first = h.dom().querySelector("p") as HTMLElement;
    const next = document.createElement("p");
    next.append((first.querySelector("a") as HTMLElement).cloneNode(true), " end");
    first.replaceChildren("see");
    first.after(next);
    await waitFor(() => h.doc().childCount > 2);
    expect(await saved()).toBe(`see\n\n[docs][r] end${NOTE}`);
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
