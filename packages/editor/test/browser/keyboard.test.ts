import { afterEach, describe, expect, it } from "vitest";
import { isMac } from "../../src/ui/shortcuts.ts";
import { clickAfter, clickBefore, type Harness, mod, setup, type } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

const press = (keys: string) => type(keys);
const chord = (key: string, ...modifiers: string[]) =>
  type(
    `${modifiers.map((m) => `{${m}>}`).join("")}${key}${modifiers
      .map((m) => `{/${m}}`)
      .reverse()
      .join("")}`,
  );

describe("lists", () => {
  it("Enter splits an item, Enter on an empty item leaves the list", async () => {
    h = setup("- a");
    await clickAfter(h, "a");
    await press("{Enter}b{Enter}{Enter}after");
    expect(h.shape()).toBe(
      'doc(bullet_list(list_item(paragraph("a")), list_item(paragraph("b"))), paragraph("after"))',
    );
  });

  it("Enter in a task makes a new unchecked task", async () => {
    h = setup("- [x] done");
    await clickAfter(h, "done");
    await press("{Enter}next");
    const list = h.doc().firstChild;
    expect(list?.childCount).toBe(2);
    expect(list?.child(1).attrs.checked).toBe(false);
    expect(list?.child(1).textContent).toBe("next");
  });

  it("Tab nests an item and Shift+Tab lifts it back", async () => {
    h = setup("- a\n- b");
    await clickAfter(h, "b");
    await press("{Tab}");
    expect(h.shape()).toBe(
      'doc(bullet_list(list_item(paragraph("a"), bullet_list(list_item(paragraph("b"))))))',
    );
    await chord("{Tab}", "Shift");
    expect(h.shape()).toBe(
      'doc(bullet_list(list_item(paragraph("a")), list_item(paragraph("b"))))',
    );
  });

  it("a list made by Tab keeps the marker of the list around it", async () => {
    h = setup("* a\n* b\n\n1) one\n2) two\n");
    await clickAfter(h, "b");
    await press("{Tab}");
    await clickAfter(h, "two");
    await press("{Tab}");
    expect(await h.editor.markdown(h.session)).toBe("* a\n  * b\n\n1) one\n   1) two\n");
  });

  it("Tab in a list never moves focus out of the editor", async () => {
    h = setup("- a");
    await clickAfter(h, "a");
    await press("{Tab}");
    expect(document.activeElement).toBe(h.dom());
  });

  it("Backspace at the start of an item lifts it out of the list", async () => {
    h = setup("- a\n- b");
    await clickBefore(h, "b");
    await press("{Backspace}");
    expect(h.shape()).toBe('doc(bullet_list(list_item(paragraph("a"))), paragraph("b"))');
  });

  it("clicking a task checkbox toggles it and is undoable", async () => {
    h = setup("- [ ] todo");
    const box = h.mount.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!box) throw new Error("no checkbox");
    await box.click();
    expect(h.doc().firstChild?.firstChild?.attrs.checked).toBe(true);
    h.editor.run("undo");
    expect(h.doc().firstChild?.firstChild?.attrs.checked).toBe(false);
  });
});

describe("shortcuts", () => {
  it("Mod+B with the caret in a word bolds the word", async () => {
    h = setup("one two three");
    await clickAfter(h, "tw");
    await chord("b", mod);
    expect(h.shape()).toBe('doc(paragraph("one ", strong("two"), " three"))');
    await chord("b", mod);
    expect(h.shape()).toBe('doc(paragraph("one two three"))');
  });

  it("Mod+I and Mod+Shift+X format the word", async () => {
    h = setup("word");
    await clickAfter(h, "wo");
    await chord("i", mod);
    await chord("x", mod, "Shift");
    expect(h.shape()).toBe('doc(paragraph(em(strike("word"))))');
  });

  it("Mod+E makes a selection inline code, and inserts a code block at a bare caret", async () => {
    h = setup("some word");
    await clickAfter(h, "some");
    await chord("{ArrowRight}", "Shift");
    await chord("{ArrowRight}", "Shift");
    await chord("e", mod);
    // Whitespace at the edges of the selection stays outside the mark.
    expect(h.shape()).toBe('doc(paragraph("some ", code("w"), "ord"))');
    await clickAfter(h, "ord");
    await chord("e", mod);
    expect(h.doc().lastChild?.type.name).toBe("code_block");
  });

  it("Mod+Alt+1..3 toggle headings", async () => {
    h = setup("title");
    await clickAfter(h, "title");
    await chord("2", mod, "Alt");
    expect(h.doc().firstChild?.type.name).toBe("heading");
    expect(h.doc().firstChild?.attrs.level).toBe(2);
    await chord("2", mod, "Alt");
    expect(h.doc().firstChild?.type.name).toBe("paragraph");
  });

  it("Mod+Shift+8 and Mod+Shift+7 toggle and convert lists", async () => {
    h = setup("item");
    await clickAfter(h, "item");
    await chord("8", mod, "Shift");
    expect(h.shape()).toBe('doc(bullet_list(list_item(paragraph("item"))))');
    await chord("7", mod, "Shift");
    expect(h.shape()).toBe('doc(ordered_list(list_item(paragraph("item"))))');
    await chord("7", mod, "Shift");
    expect(h.shape()).toBe('doc(paragraph("item"))');
  });

  it("Mod+K asks for a link and applies it to the selection", async () => {
    h = setup("go here");
    h.answers.push({ href: "https://example.com", text: "here" });
    await clickAfter(h, "her");
    await chord("k", mod);
    await expect.poll(() => h.dialogs.length).toBe(1);
    await expect.poll(() => h.shape()).toContain("link(");
  });

  it("undo and redo", async () => {
    h = setup("a");
    await clickAfter(h, "a");
    await press("bc");
    await chord("z", mod);
    expect(h.shape()).toBe('doc(paragraph("a"))');
    await chord("z", mod, "Shift");
    expect(h.shape()).toBe('doc(paragraph("abc"))');
  });

  it("Shift+Enter inserts a line break", async () => {
    h = setup("a");
    await clickAfter(h, "a");
    await chord("{Enter}", "Shift");
    await press("b");
    expect(h.shape()).toBe('doc(paragraph("a", hard_break, "b"))');
  });
});

describe("code blocks", () => {
  const fenced = "```js\nlet a\n```";

  it("Tab indents with two spaces inside code", async () => {
    h = setup(fenced);
    await clickBefore(h, "let");
    await press("{Tab}");
    expect(h.doc().firstChild?.textContent).toBe("  let a");
  });

  it("three Enters at the end leave the block", async () => {
    h = setup(fenced);
    await clickAfter(h, "let a");
    await press("{Enter}{Enter}{Enter}out");
    expect(h.doc().childCount).toBe(2);
    expect(h.doc().firstChild?.textContent).toBe("let a");
    expect(h.doc().lastChild?.textContent).toBe("out");
  });

  it("ArrowDown on the last line leaves the block into a new paragraph", async () => {
    h = setup(fenced);
    await clickAfter(h, "let a");
    await press("{ArrowDown}x");
    expect(h.doc().lastChild?.type.name).toBe("paragraph");
    expect(h.doc().lastChild?.textContent).toBe("x");
  });

  it("line numbers are not part of the text", async () => {
    h = setup("```\none\ntwo\n```");
    const gutter = h.mount.querySelector(".md-code-gutter");
    expect(gutter?.textContent).toBe("1\n2");
    expect(h.doc().firstChild?.textContent).toBe("one\ntwo");
  });
});

describe("line edges", () => {
  it.skipIf(!isMac)(
    "Cmd+Arrow at the edge of a line never selects the block beside it",
    async () => {
      h = setup("before\n\n$$\nx^2\n$$\n\nafter\n");
      await clickAfter(h, "before");
      await chord("{ArrowRight}", "Meta");
      expect(h.editor.session?.state.selection.toJSON().type).toBe("text");
      await press("1");
      await clickBefore(h, "after");
      await chord("{ArrowLeft}", "Meta");
      expect(h.editor.session?.state.selection.toJSON().type).toBe("text");
      await press("2");
      expect(h.shape()).toMatch(/^doc\(paragraph\("before1"\), \w+.*, paragraph\("2after"\)\)$/);
    },
  );
});
