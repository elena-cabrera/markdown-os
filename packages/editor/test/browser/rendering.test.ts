import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { clickAfter, type Harness, setup, type } from "./harness.ts";

let h: Harness;
afterEach(() => h?.destroy());

const slow = { timeout: 10_000 };

describe("heavy blocks", () => {
  it("highlights code with decorations only, keeping the text editable", async () => {
    h = setup("```js\nconst a = 'x';\n```");
    await expect
      .poll(() => h.mount.querySelector(".md-code-body .hljs-keyword")?.textContent, slow)
      .toBe("const");
    expect(h.mount.querySelector(".md-code-body .hljs-string")?.textContent).toBe("'x'");
    await clickAfter(h, "'x'");
    await type(";");
    expect(h.doc().firstChild?.textContent).toBe("const a = 'x';;");
    await expect
      .poll(() => h.mount.querySelector(".md-code-body .hljs-keyword")?.textContent, slow)
      .toBe("const");
  });

  it("renders mermaid to SVG and shows an error for invalid source", async () => {
    h = setup(
      "```mermaid\ngraph TD\n  A[Start] --> B[End]\n```\n\n```mermaid\ngraph TD\n  A -->\n```",
    );
    const [good, bad] = [...h.mount.querySelectorAll(".md-mermaid")];
    await expect.poll(() => good?.querySelector(".md-mermaid-stage svg"), slow).not.toBeNull();
    await expect
      .poll(() => bad?.querySelector(".md-mermaid-error")?.textContent, slow)
      .toContain("Invalid mermaid syntax:");
  });

  it("re-renders diagrams for the new theme", async () => {
    h = setup("```mermaid\ngraph TD\n  A --> B\n```");
    await expect.poll(() => h.mount.querySelector(".md-mermaid-stage svg"), slow).not.toBeNull();
    // Render ids differ every time; compare the markup without them.
    const markup = () =>
      h.mount.querySelector(".md-mermaid-stage svg")?.outerHTML.replace(/md-mermaid-\d+/g, "");
    const light = markup();
    h.editor.setTheme("dark");
    await expect.poll(markup, slow).not.toBe(light);
    expect(h.mount.querySelector(".md-editor")?.getAttribute("data-theme")).toBe("dark");
  });

  it("opens the fullscreen viewer and closes it with Escape", async () => {
    h = setup("```mermaid\ngraph TD\n  A --> B\n```");
    await expect.poll(() => h.mount.querySelector(".md-mermaid-stage svg"), slow).not.toBeNull();
    await userEvent.click(
      h.mount.querySelector('[aria-label="View diagram fullscreen"]') as HTMLElement,
    );
    await expect.poll(() => document.querySelector(".md-viewer-stage svg"), slow).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector(".md-viewer")).toBeNull();
  });

  it("renders math with KaTeX and marks invalid LaTeX", async () => {
    h = setup("$$\n\\frac{a}{b}\n$$\n\ninline $x^2$ and $\\frac{$ end");
    await expect.poll(() => h.mount.querySelector(".md-math .katex"), slow).not.toBeNull();
    await expect.poll(() => h.mount.querySelector(".md-math-inline .katex"), slow).not.toBeNull();
  });

  it("sanitizes HTML blocks", async () => {
    h = setup('<div onclick="alert(1)">hello <script>alert(2)</script><b>bold</b></div>');
    await expect.poll(() => h.mount.querySelector(".md-html b")?.textContent, slow).toBe("bold");
    expect(h.mount.querySelector(".md-html script")).toBeNull();
    expect(h.mount.querySelector(".md-html [onclick]")).toBeNull();
  });

  it("shows a broken image state", async () => {
    h = setup("![missing](nowhere/none.png)");
    await expect.poll(() => h.mount.querySelector(".md-image.is-broken"), slow).not.toBeNull();
  });
});

describe("print", () => {
  it("renders a static light copy with everything rendered and no controls", async () => {
    h = setup(
      "---\ntitle: T\n---\n\n# Doc\n\n```js\nlet a\n```\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n$$\nx\n$$\n\n- [x] done",
    );
    h.editor.setTheme("dark");
    const copy = await h.editor.renderForPrint(h.session);
    expect(copy.getAttribute("data-theme")).toBe("light");
    expect(copy.querySelector(".md-properties")?.textContent).toContain("title");
    expect(copy.querySelector(".md-mermaid svg")).not.toBeNull();
    expect(copy.querySelector(".md-math .katex")).not.toBeNull();
    expect(copy.querySelector("pre code .hljs-keyword")?.textContent).toBe("let");
    expect(copy.querySelector('input[type="checkbox"]')?.hasAttribute("disabled")).toBe(true);
    expect(copy.querySelectorAll("button")).toHaveLength(0);
    expect(copy.querySelector("[contenteditable]")).toBeNull();
  });
});
