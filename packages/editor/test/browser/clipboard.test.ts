import type { Node } from "prosemirror-model";
import { afterEach, describe, expect, it } from "vitest";
import { parseMarkdown } from "../../src/markdown/index.ts";
import { clickAfter, clickBefore, type Harness, mod, setup, type, waitFor } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

function paste(data: Record<string, string>, files: File[] = []) {
  const transfer = new DataTransfer();
  for (const [kind, value] of Object.entries(data)) transfer.setData(kind, value);
  for (const file of files) transfer.items.add(file);
  h.dom().dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
  );
}

function copied(): DataTransfer {
  const transfer = new DataTransfer();
  h.dom().dispatchEvent(
    new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }),
  );
  return transfer;
}

const copy = () => copied().getData("text/plain");

function drop(html: string, at: HTMLElement) {
  const transfer = new DataTransfer();
  transfer.setData("text/html", html);
  transfer.setData("text/plain", at.textContent ?? "");
  const box = at.getBoundingClientRect();
  at.dispatchEvent(
    new DragEvent("drop", {
      dataTransfer: transfer,
      clientX: box.right - 1,
      clientY: box.top + box.height / 2,
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe("paste", () => {
  it("plain text that is markdown becomes formatted content", async () => {
    h = setup("");
    h.editor.focus();
    paste({ "text/plain": "# Title\n\n- **one**\n- two" });
    expect(h.shape()).toBe(
      'doc(heading("Title"), bullet_list(list_item(paragraph(strong("one"))), list_item(paragraph("two"))))',
    );
  });

  it("plain prose stays plain text", async () => {
    h = setup("");
    h.editor.focus();
    paste({ "text/plain": "2 * 3 = 6, isn't it" });
    expect(h.shape()).toBe('doc(paragraph("2 * 3 = 6, isn\'t it"))');
  });

  it("HTML goes through the schema and loses unsafe links", async () => {
    h = setup("");
    h.editor.focus();
    paste({
      "text/plain": "Hi bold bad",
      "text/html": '<h2>Hi</h2><p><b>bold</b> <a href="javascript:alert(1)">bad</a></p>',
    });
    expect(h.shape()).toBe('doc(heading("Hi"), paragraph(strong("bold"), " bad"))');
  });

  it("pasted images are stored through the host", async () => {
    h = setup("x");
    await clickAfter(h, "x");
    const file = new File([new Uint8Array([137, 80, 78, 71])], "pic.png", { type: "image/png" });
    paste({}, [file]);
    await expect.poll(() => h.saved.length).toBe(1);
    await expect.poll(() => h.shape()).toBe('doc(paragraph("x", image))');
    let src = "";
    h.doc().descendants((node) => {
      if (node.type.name === "image") src = node.attrs.src;
    });
    expect(src).toBe("images/pic.png");
  });

  it("a paste is one undo step", async () => {
    h = setup("");
    h.editor.focus();
    paste({ "text/plain": "> quoted **text**\n\n- item" });
    expect(h.shape()).toContain("blockquote");
    h.editor.run("undo");
    expect(h.shape()).toBe("doc(paragraph)");
  });
});

describe("a pasted link is written as its own", () => {
  it.each([
    [
      "see https://e.com end",
      '<a href="https://e.com">click</a>',
      "see https://e.com end[click](https://e.com)",
    ],
    [
      "see <https://e.com> end",
      '<a href="https://e.com">click</a>',
      "see <https://e.com> end[click](https://e.com)",
    ],
    [
      'see [docs](https://e.com "T") end',
      '<a href="https://e.com">click</a>',
      'see [docs](https://e.com "T") end[click](https://e.com)',
    ],
    [
      "see [docs][r] end\n\n[r]: https://e.com",
      '<a href="https://e.com" title="Other">click</a>',
      'see [docs][r] end[click](https://e.com "Other")\n\n[r]: https://e.com',
    ],
  ])("in %j", async (source, html, expected) => {
    h = setup(source);
    await clickAfter(h, "end");
    paste({ "text/html": html, "text/plain": "click" });
    expect(await h.editor.markdown(h.session)).toBe(expected);
  });

  it("when copied in the editor and pasted next to a bare address", async () => {
    h = setup("Read [the guide](https://e.com) first.\n\nSee https://e.com now");
    await clickAfter(h, "first.");
    const range = document.createRange();
    range.selectNodeContents(h.dom().querySelector("a") as HTMLElement);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    await waitFor(() => !h.session.state.selection.empty);
    const data = copied();
    await clickAfter(h, "now");
    paste({ "text/html": data.getData("text/html"), "text/plain": data.getData("text/plain") });
    expect(await h.editor.markdown(h.session)).toBe(
      "Read [the guide](https://e.com) first.\n\nSee https://e.com now[the guide](https://e.com)",
    );
  });

  it.each([
    ["https://e.com/a", "https://e.com/a"],
    ["http://www.e.com", "www.e.com"],
    ["mailto:me@e.com", "me@e.com"],
  ])("as a bare address when %s is all it says", async (href, text) => {
    h = setup("see");
    await clickAfter(h, "see");
    paste({ "text/html": `: <a href="${href}">${text}</a> end`, "text/plain": `: ${text} end` });
    expect(await h.editor.markdown(h.session)).toBe(`see: ${text} end`);
  });

  it("when dropped", async () => {
    h = setup("see https://e.com end");
    drop('<a href="https://e.com">click</a>', h.dom().querySelector("p") as HTMLElement);
    expect(await h.editor.markdown(h.session)).toBe("see https://e.com end[click](https://e.com)");
  });
});

describe("paste in the middle of a sentence", () => {
  it("inline markdown keeps the spaces around it", async () => {
    h = setup("Merge sort wins.");
    await clickAfter(h, "wins.");
    paste({ "text/plain": " See [the code](https://e.com/sort.c)." });
    expect(await h.editor.markdown(h.session)).toBe(
      "Merge sort wins. See [the code](https://e.com/sort.c).",
    );
  });

  it("before a word, the space after it too", async () => {
    h = setup("Read this.");
    await clickBefore(h, "this");
    paste({ "text/plain": "**all of** " });
    expect(await h.editor.markdown(h.session)).toBe("Read **all of** this.");
  });
  it("not at the start or the end of a paragraph, where the file cannot hold them", async () => {
    h = setup("Start here.");
    await clickBefore(h, "Start");
    paste({ "text/plain": " **x** " });
    expect(h.doc().firstChild?.firstChild?.text).toBe("x");
    await clickAfter(h, "here.");
    paste({ "text/plain": " See **this** " });
    expect(h.doc().firstChild?.lastChild?.text).toBe("this");
    expect(await h.editor.markdown(h.session)).toBe("**x** Start here. See **this**");
  });
});

describe("paste in a table cell", () => {
  const table = "| Name | Link |\n|---|---|\n| one | two |\n";

  /** The table's rows, each the text of its cells; every row as long as the header. */
  function rows(): string[][] {
    const table = h.doc().firstChild;
    expect(table?.type.name).toBe("table");
    const out: string[][] = [];
    table?.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => {
        cells.push(cell.textContent);
      });
      out.push(cells);
    });
    expect(table?.firstChild?.firstChild?.type.name).toBe("table_header");
    return out;
  }

  it.each([
    ["blocks", "# Title\n\npara", "oneTitlepara"],
    ["a list", "- a\n- b", "oneab"],
    ["code", "```\nlet x\nlet y\n```", "onelet xlet y"],
    ["a table", "| x | y |\n|---|---|\n| 1 | 2 |", "onex y1 2"],
  ])("%s goes into the cell as its text", async (_kind, text, cell) => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "one");
    paste({ "text/plain": text });
    expect(h.doc().childCount).toBe(1);
    expect(rows()).toEqual([
      ["Name", "Link"],
      [cell, "two"],
    ]);
    const saved = await h.editor.markdown(h.session);
    expect(saved.split("\n").filter((line) => line.startsWith("|"))).toHaveLength(3);
  });

  it("a table copied from a page fills the cells, and only the first row is the header", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "one");
    paste({
      "text/plain": "x\ty\n1\t2",
      "text/html": "<table><tr><th>x</th><th>y</th></tr><tr><td>1</td><td>2</td></tr></table>",
    });
    const types: string[][] = [];
    h.doc().firstChild?.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => {
        cells.push(cell.type.name);
      });
      types.push(cells);
    });
    expect(types).toEqual([
      ["table_header", "table_header"],
      ["table_cell", "table_cell"],
      ["table_cell", "table_cell"],
    ]);
  });

  it.each([
    ["a quote", "> q1\n> q2"],
    ["a list", "- a\n- b"],
  ])("%s gives a cell that reads back the same from the saved file", async (_kind, text) => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "one");
    paste({ "text/plain": text });
    const saved = await h.editor.markdown(h.session);
    const shape = (node: Node | null) =>
      JSON.stringify(node?.toJSON()).replace(/"sid":[^,}]+/g, "");
    expect(shape(h.doc().firstChild)).toBe(shape(parseMarkdown(saved).doc.firstChild));
  });

  it("HTML with several blocks too", async () => {
    h = setup(table);
    await h.editor.preload();
    await clickAfter(h, "one");
    paste({ "text/plain": "A B", "text/html": "<p>A</p><p><b>B</b></p>" });
    expect(rows()).toEqual([
      ["Name", "Link"],
      ["oneAB", "two"],
    ]);
  });
});

describe("copy", () => {
  it("puts markdown in text/plain", async () => {
    h = setup("# Title\n\nSome **bold** and a [link](https://x.y).\n\n- a\n- b");
    await clickAfter(h, "b");
    await type(`{${mod}>}a{/${mod}}`);
    expect(copy()).toBe("# Title\n\nSome **bold** and a [link](https://x.y).\n\n- a\n- b\n");
  });

  it("copied list items are written as a list", async () => {
    h = setup("- one\n- two\n- three");
    await clickBefore(h, "one");
    await type("{Shift>}{ArrowDown}{ArrowRight}{ArrowRight}{/Shift}");
    expect(copy()).toBe("- one\n- tw\n");
  });
});
