import { afterEach, describe, expect, it } from "vitest";
import { type Harness, setup, type } from "./harness.ts";

let h: Harness;

async function typeInEmpty(text: string) {
  h = setup("");
  h.editor.focus();
  await type(text);
}

afterEach(() => h?.destroy());

describe("inline input rules", () => {
  it.each([
    ["**bold** ", 'doc(paragraph(strong("bold"), " "))'],
    ["__bold__ ", 'doc(paragraph(strong("bold"), " "))'],
    ["*it* ", 'doc(paragraph(em("it"), " "))'],
    ["_it_ ", 'doc(paragraph(em("it"), " "))'],
    ["~~gone~~ ", 'doc(paragraph(strike("gone"), " "))'],
    ["`code` ", 'doc(paragraph(code("code"), " "))'],
  ])("%j formats", async (input, shape) => {
    await typeInEmpty(input);
    expect(h.shape()).toBe(shape);
  });

  it("does not format inside words or around spaces", async () => {
    await typeInEmpty("snake_case_name and 2*3*4 and ** x**");
    expect(h.shape()).toBe('doc(paragraph("snake_case_name and 2*3*4 and ** x**"))');
  });

  it("does not format inside inline code", async () => {
    await typeInEmpty("`ab` ");
    await type("{ArrowLeft}{ArrowLeft}{ArrowLeft}**x**");
    expect(h.shape()).toBe('doc(paragraph(code("a**x**b"), " "))');
  });

  it("text typed after a converted mark is plain", async () => {
    await typeInEmpty("**b**x");
    expect(h.shape()).toBe('doc(paragraph(strong("b"), "x"))');
  });

  it("Backspace right after a rule undoes it", async () => {
    await typeInEmpty("**b**");
    await type("{Backspace}");
    expect(h.shape()).toBe('doc(paragraph("**b**"))');
  });
});

describe("block input rules", () => {
  it.each([
    ["# Title", 'doc(heading("Title"))'],
    ["### Third", 'doc(heading("Third"))'],
    ["> quoted", 'doc(blockquote(paragraph("quoted")))'],
    ["- item", 'doc(bullet_list(list_item(paragraph("item"))))'],
    ["* item", 'doc(bullet_list(list_item(paragraph("item"))))'],
    ["1. item", 'doc(ordered_list(list_item(paragraph("item"))))'],
    ["[[ ] task", 'doc(bullet_list(list_item(paragraph("task"))))'],
    ["- [[ ] task", 'doc(bullet_list(list_item(paragraph("task"))))'],
  ])("%j", async (input, shape) => {
    await typeInEmpty(input);
    expect(h.shape()).toBe(shape);
  });

  it("heading levels follow the number of #", async () => {
    await typeInEmpty("### Third");
    expect(h.doc().firstChild?.attrs.level).toBe(3);
  });

  it("task rules make unchecked task items, [x] checked ones", async () => {
    await typeInEmpty("[[ ] open");
    expect(h.doc().firstChild?.firstChild?.attrs.checked).toBe(false);
    await typeInEmpty("- [[x] done");
    expect(h.doc().firstChild?.firstChild?.attrs.checked).toBe(true);
  });

  it("ordered lists keep their start number", async () => {
    await typeInEmpty("3. third");
    expect(h.doc().firstChild?.attrs.start).toBe(3);
  });

  it("Backspace right after a block rule gives the typed text back", async () => {
    await typeInEmpty("# ");
    await type("{Backspace}");
    expect(h.shape()).toBe('doc(paragraph("# "))');
  });

  it("a list rule does not fire inside a list item", async () => {
    await typeInEmpty("- a{Enter}- b");
    expect(h.shape()).toBe(
      'doc(bullet_list(list_item(paragraph("a")), list_item(paragraph("- b"))))',
    );
  });
});
