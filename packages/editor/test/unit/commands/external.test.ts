import { describe, expect, it } from "vitest";
import { Headless } from "./headless.ts";

/** Puts the caret after `at`, applies `disk`, types `typed` and returns the save. */
function typeAfterChange(text: string, at: string, disk: string, typed: string): string {
  const ed = new Headless(text);
  ed.select(ed.find(at));
  ed.external(disk);
  expect(ed.save()).toBe(disk);
  ed.type(typed);
  return ed.save();
}

describe("a change on disk keeps the caret at its place in the text", () => {
  it("when the caret's own paragraph changed", () => {
    const out = typeAfterChange(
      "All notable changes are here.\n\n## Unreleased\n",
      "are here",
      "Every notable changes are here.\n\n## Unreleased\n",
      " too",
    );
    expect(out).toBe("Every notable changes are here too.\n\n## Unreleased\n");
  });

  it.each([
    ["a list item", "- one\n- two words\n- three\n", "two", "- one\n- 2 two words\n- three\n"],
    ["a quote", "> first line\n> second\n", "sec", "> 1st line\n> second\n"],
    [
      "a table cell",
      "| a | b |\n|---|---|\n| cell | x |\n",
      "cell",
      "| A | b |\n|---|---|\n| cell | y |\n",
    ],
    ["code", "```\nlet a = 1\nlet b = 2\n```\n", "let b", "```\nlet a = 10\nlet b = 2\n```\n"],
    [
      "a nested list",
      "- a\n  - deep text\n- b\n",
      "deep",
      "- a\n  - very deep text\n- b changed\n",
    ],
  ])("in %s", (_kind, text, at, disk) => {
    const out = typeAfterChange(text, at, disk, "!");
    expect(out).toBe(disk.replace(at, `${at}!`));
  });

  it.each([
    ["at both ends", "one two three four five\n", "three", "ONE two three four FIVE\n"],
    ["first letter and final period", "we said it works\n", "said", "We said it works.\n"],
    [
      "in two cells of its row",
      "| a | b |\n|---|---|\n| one two | z |\n",
      "tw",
      "| a | b |\n|---|---|\n| ONE two | Z |\n",
    ],
    [
      "in two lines of code",
      "```\nlet a = 1\nlet b = 2\nlet c = 3\n```\n",
      "let b",
      "```\nlet a = 10\nlet b = 2\nlet c = 30\n```\n",
    ],
    [
      "inside its inline code span",
      "Call `render all()` now.\n",
      "render",
      "Call `render every()` now.\n",
    ],
  ])("when its block changed on both sides of it: %s", (_kind, text, at, disk) => {
    expect(typeAfterChange(text, at, disk, "X")).toBe(disk.replace(at, `${at}X`));
  });

  it("keeps undo of typing inside an inline code span that changed on disk", () => {
    const ed = new Headless("Call `render()` now.\n");
    ed.select(ed.find("render"));
    ed.type("QQ");
    ed.external("Calls `renderQQ()` now.\n");
    ed.undo();
    ed.undo();
    expect(ed.save()).toBe("Calls `render()` now.\n");
    ed.redo();
    ed.redo();
    expect(ed.save()).toBe("Calls `renderQQ()` now.\n");
  });

  it("when blocks were added before the caret's paragraph in the same change", () => {
    const out = typeAfterChange(
      "Intro\n\nThe caret is here.\n\nEnd\n",
      "is here",
      "Intro changed\n\nNew paragraph.\n\nThe caret is here, edited.\n\nEnd\n",
      "!",
    );
    expect(out).toBe("Intro changed\n\nNew paragraph.\n\nThe caret is here!, edited.\n\nEnd\n");
  });

  it("keeps a selection on the same text", () => {
    const ed = new Headless("Select these words please.\n\nNext\n");
    ed.select(ed.find("these", true), ed.find("words"));
    ed.external("Now select these words please.\n\nNext\n");
    const { from, to } = ed.state.selection;
    expect(ed.doc.textBetween(from, to)).toBe("these words");
  });

  it("stays in its block when the text around it is gone", () => {
    const ed = new Headless("Alpha beta gamma\n\n## Next\n");
    ed.select(ed.find("beta"));
    ed.external("Something else entirely\n\n## Next\n");
    ed.type("X");
    expect(ed.doc.child(1).textContent).toBe("Next");
    expect(ed.doc.child(0).textContent).toContain("X");
  });

  it("keeps undo and redo of the user's own edits, also in the paragraph that changed", () => {
    const ed = new Headless("First paragraph.\n\nSecond paragraph.\n");
    ed.dispatch(ed.state.tr.insertText(" typed", ed.find("Second")));
    ed.dispatch(ed.state.tr.insertText(" too", ed.find("First")));
    ed.external("First too paragraph, changed.\n\n2nd typed paragraph.\n");
    ed.undo();
    expect(ed.save()).toBe("First paragraph, changed.\n\n2nd typed paragraph.\n");
    ed.undo();
    expect(ed.save()).toBe("First paragraph, changed.\n\n2nd paragraph.\n");
    ed.redo();
    ed.redo();
    expect(ed.save()).toBe("First too paragraph, changed.\n\n2nd typed paragraph.\n");
  });

  it.each([
    ["a list that changes kind", "- a\n- b\n", "1. a\n2. b\n", "a", "1. a!\n2. b\n"],
    [
      "an ATX heading made setext",
      "# Title\n\ntext\n",
      "Title\n=====\n\ntext\n",
      "Tit",
      "Tit!le\n=====\n\ntext\n",
    ],
    [
      "a table added after an edit",
      "para\n",
      "para, longer\n\n| a |\n|---|\n| 1 |\n",
      "pa",
      "pa!ra, longer\n\n| a |\n|---|\n| 1 |\n",
    ],
    [
      "a quote removed before an edit",
      "> quote\n\nafter\n",
      "after, edited\n",
      "af",
      "af!ter, edited\n",
    ],
    ["two paragraphs joined", "one\n\ntwo\n", "one\ntwo\n", "tw", "one\ntw!o\n"],
  ])("with %s, serializes to the new text and keeps the caret", (_kind, text, disk, at, typed) => {
    const ed = new Headless(text);
    ed.select(ed.find(at));
    ed.external(disk);
    expect(ed.save()).toBe(disk);
    ed.type("!");
    expect(ed.save()).toBe(typed);
  });
});
