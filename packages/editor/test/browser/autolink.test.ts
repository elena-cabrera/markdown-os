import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";
import { loadDeferred } from "../../src/deferred.ts";
import { parseMarkdown } from "../../src/markdown/index.ts";
import { schema } from "../../src/schema.ts";
import { autolinkPlugin } from "../../src/state/autolink.ts";
import { clickAfter, type Harness, mod, setup, type } from "./harness.ts";

const { link } = schema.marks;

let h: Harness;
afterEach(() => h?.destroy());

function links(): string[] {
  const found: string[] = [];
  h.doc().descendants((node) => {
    const link = node.marks.find((mark) => mark.type.name === "link");
    if (link) found.push(`${node.text} ${link.attrs.kind} ${link.attrs.href}`);
  });
  return found;
}

describe("typed addresses", () => {
  it.each([
    ["https://example.com", "https://example.com bare https://example.com"],
    ["a@b.co", "a@b.co bare mailto:a@b.co"],
  ])("%s is saved as typed, a link as reading it gives", async (address, link) => {
    h = setup("Contact:");
    await clickAfter(h, "Contact:");
    await type(` ${address}, thanks`);
    expect(links()).toEqual([link]);
    expect(await h.editor.markdown(h.session)).toBe(`Contact: ${address}, thanks`);
  });

  it.each([
    [" _www.e.com_ ok", "Contact: _www.e.com_ ok", ["www.e.com bare http://www.e.com"]],
    [" `a@b.co` ok", "Contact: `a@b.co` ok", []],
  ])(
    "an address closed in a mark as it is typed leaves the text after it plain: %s",
    async (typed, saved, found) => {
      h = setup("Contact:");
      await clickAfter(h, "Contact:");
      await type(typed);
      expect(links()).toEqual(found);
      expect(await h.editor.markdown(h.session)).toBe(saved);
    },
  );

  it("an address typed in bold is a link and keeps the bold whole", async () => {
    h = setup("**bold** end");
    await clickAfter(h, "bold");
    await type(" https://e.com");
    expect(links()).toEqual(["https://e.com bare https://e.com"]);
    expect(await h.editor.markdown(h.session)).toBe("**bold https://e.com** end");
  });

  it("one undo takes back the typing and the link", async () => {
    h = setup("Contact:");
    await clickAfter(h, "Contact:");
    await type(" www.e.com");
    expect(links()).toEqual(["www.e.com bare http://www.e.com"]);
    await type(`{${mod}>}z{/${mod}}`);
    expect(h.shape()).toBe('doc(paragraph("Contact:"))');
  });

  it("waits for an IME composition to end", async () => {
    await loadDeferred();
    const mount = document.createElement("div");
    document.body.append(mount);
    const doc = parseMarkdown("Contact:").doc;
    const view = new EditorView(mount, {
      state: EditorState.create({ doc, plugins: [autolinkPlugin()] }),
    });
    const composition = (type: string) =>
      view.dom.dispatchEvent(new CompositionEvent(type, { bubbles: true, data: "" }));
    composition("compositionstart");
    expect(view.composing).toBe(true);
    // What ProseMirror dispatches for text composed so far.
    const end = view.state.doc.content.size - 1;
    const tr = view.state.tr.insertText(" a@b.co", end);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 7)).setMeta("composition", 1));
    const marked = () => view.state.doc.rangeHasMark(0, view.state.doc.content.size, link);
    expect(marked()).toBe(false);
    composition("compositionend");
    await expect.poll(marked).toBe(true);
    view.destroy();
    mount.remove();
  });
});
