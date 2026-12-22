import { afterEach, describe, expect, it } from "vitest";
import { clickAfter, clickBefore, type Harness, mod, setup, type } from "./harness.ts";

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

function copy(): string {
  const transfer = new DataTransfer();
  h.dom().dispatchEvent(
    new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }),
  );
  return transfer.getData("text/plain");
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
