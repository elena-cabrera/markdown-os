import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import {
  clickAfter,
  clickBefore,
  type Harness,
  mathRendered,
  nextFrame,
  setup,
  type,
} from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

async function setupMath() {
  h = setup(mathDoc);
  await mathRendered(h);
}

const mathDoc = "before\n\n$$\nx^2\n$$\n\nafter";
const names = () => {
  const out: string[] = [];
  h.doc().forEach((node) => {
    out.push(node.type.name);
  });
  return out;
};

function element(selector: string): HTMLElement {
  const el = h.mount.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
}

/** Block buttons are made once the block is near the viewport, on the next frame. */
async function control(selector: string): Promise<HTMLElement> {
  await expect.poll(() => h.mount.querySelector(selector)).not.toBeNull();
  return element(selector);
}

describe("atomic blocks", () => {
  it("Delete at the end of a paragraph selects the next block, a second Delete removes it", async () => {
    await setupMath();
    await clickAfter(h, "before");
    await type("{Delete}");
    expect(element(".md-math").classList).toContain("ProseMirror-selectednode");
    await type("{Delete}");
    expect(names()).toEqual(["paragraph", "paragraph"]);
  });

  it("Backspace at the start of a paragraph selects the block before it", async () => {
    await setupMath();
    await clickBefore(h, "after");
    await type("{Backspace}");
    expect(element(".md-math").classList).toContain("ProseMirror-selectednode");
    await type("{Backspace}");
    expect(names()).toEqual(["paragraph", "paragraph"]);
  });

  it("ArrowDown from the line above selects the block; Escape puts the caret after it", async () => {
    await setupMath();
    await clickAfter(h, "before");
    await type("{ArrowDown}");
    expect(element(".md-math").classList).toContain("ProseMirror-selectednode");
    await type("{Escape}y");
    expect(h.doc().lastChild?.textContent).toBe("yafter");
  });

  it("Enter on a selected block opens a paragraph after it", async () => {
    await setupMath();
    await clickBefore(h, "after");
    await type("{Backspace}{Enter}new");
    expect(names()).toEqual(["paragraph", "math_block", "paragraph", "paragraph"]);
    expect(h.doc().child(2).textContent).toBe("new");
  });

  it("typing on a selected block writes into a new paragraph after it", async () => {
    await setupMath();
    await clickBefore(h, "after");
    await type("{Backspace}z");
    expect(names()).toEqual(["paragraph", "math_block", "paragraph", "paragraph"]);
    expect(h.doc().child(2).textContent).toBe("z");
  });

  it("the remove button deletes the block and undo brings it back", async () => {
    h = setup("```js\nlet a\n```");
    await userEvent.click(await control('.md-code-block [aria-label="Remove code block"]'));
    expect(h.doc().firstChild?.type.name).not.toBe("code_block");
    h.editor.run("undo");
    expect(h.doc().firstChild?.type.name).toBe("code_block");
    expect(h.doc().firstChild?.textContent).toBe("let a");
  });

  it("clicking display math edits it through a form", async () => {
    await setupMath();
    h.answers.push({ tex: "y^3" });
    await userEvent.click(element(".md-math .md-math-output"));
    await expect.poll(() => h.doc().child(1).attrs.tex).toBe("y^3");
    expect(h.dialogs[0]?.fields[0]?.value).toBe("x^2");
  });

  it("the language label changes the code block's info string", async () => {
    h = setup("```js\nlet a\n```");
    h.answers.push({ language: "python" });
    await control(".md-code-actions button");
    await userEvent.click(element(".md-code-language"));
    await expect.poll(() => h.doc().firstChild?.attrs.info).toBe("python");
  });
});

describe('"+" handles', () => {
  it("hovering the top edge of a block shows a handle that adds a paragraph above", async () => {
    await setupMath();
    await userEvent.hover(element(".md-math"), { position: { x: 200, y: 4 } });
    await expect.poll(() => h.mount.querySelector(".md-gap-handle.is-before")).not.toBeNull();
    await userEvent.click(element(".md-gap-handle.is-before"));
    expect(names()).toEqual(["paragraph", "paragraph", "math_block", "paragraph"]);
    await type("above");
    expect(h.doc().child(1).textContent).toBe("above");
  });

  it("showing a handle moves nothing, so the block's buttons stay under the pointer", async () => {
    h = setup("```mermaid\ngraph TD\n  A --> B\n```\n\nafter");
    const button = await control('.md-mermaid [aria-label="View diagram fullscreen"]');
    const top = button.getBoundingClientRect().top;
    await userEvent.hover(button);
    await expect.poll(() => h.mount.querySelector(".md-gap-handle.is-before")).not.toBeNull();
    expect(button.getBoundingClientRect().top).toBe(top);
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    expect(button.contains(hit)).toBe(true);
  });

  it("hovering the bottom edge adds a paragraph below", async () => {
    await setupMath();
    await nextFrame();
    const math = element(".md-math");
    await userEvent.hover(math, { position: { x: 200, y: math.offsetHeight - 4 } });
    await expect.poll(() => h.mount.querySelector(".md-gap-handle.is-after")).not.toBeNull();
    await userEvent.click(element(".md-gap-handle.is-after"));
    expect(names()).toEqual(["paragraph", "math_block", "paragraph", "paragraph"]);
  });

  it("the handle goes away when the pointer leaves the block", async () => {
    await setupMath();
    await userEvent.hover(element(".md-math"), { position: { x: 200, y: 4 } });
    await expect.poll(() => h.mount.querySelector(".md-gap-handle")).not.toBeNull();
    await userEvent.hover(h.dom().lastElementChild as HTMLElement);
    await expect.poll(() => h.mount.querySelector(".md-gap-handle")).toBeNull();
  });
});
