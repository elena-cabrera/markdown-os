import { expect, type Page, test } from "@playwright/test";
import { app, caretAtEnd } from "../support/app.ts";
import { contrastOf } from "../support/contrast.ts";
import { dropFiles, markdownFile, pasteFiles, pngFile } from "../support/files.ts";
import { readPdf } from "../support/pdf.ts";
import { downloadActive, seedBrowserStorage } from "../support/web.ts";

const DOC = `# Notes

Some text with [a link](https://example.com/page) and \`code\`.

> A quote.

<details><summary>More</summary>Hidden part</details>

\`\`\`mermaid
graph LR
  A --> B
\`\`\`

## Second
`;

async function openDoc(page: Page, text = DOC) {
  await seedBrowserStorage(page, { "notes.md": text });
  await page.goto("./?file=notes.md");
  const ui = app(page);
  await expect(ui.editor).toContainText(text.replace(/^#* */, "").split("\n")[0] as string);
  return ui;
}

test("focus mode hides the chrome, goes full screen where allowed, and leaves on the same key", async ({
  page,
}) => {
  const ui = await openDoc(page);
  await ui.editor.click();
  await page.keyboard.press("Control+Shift+F");

  await expect(ui.tree).toBeHidden();
  await expect(ui.tabs.first()).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Contents" })).toHaveText(/Notes\s*Second/);
  await expect(ui.block("h1", "Notes")).toBeVisible();
  // Full screen when the browser grants it, the whole window when it does not.
  const mode = await page.evaluate(() =>
    document.fullscreenElement
      ? "fullscreen"
      : document.documentElement.classList.contains("focus-fallback")
        ? "window"
        : "none",
  );
  expect(["fullscreen", "window"]).toContain(mode);

  await page.keyboard.press("Control+Shift+F");
  await expect(ui.tree).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);

  // The Options menu does the same.
  await page.getByRole("button", { name: "Open options menu" }).click();
  await page.getByRole("menuitem", { name: "Focus mode" }).click();
  await expect(ui.tree).toBeHidden();
});

test("a markdown file dropped on the window is imported and opened", async ({ page }) => {
  const ui = await openDoc(page);
  await dropFiles(ui.editor, [markdownFile("dropped.md", "# Dropped\n\nFrom the desktop.\n")]);

  await expect(ui.tabs.filter({ hasText: "dropped.md" })).toHaveAttribute("aria-selected", "true");
  await expect(ui.block("h1", "Dropped")).toBeVisible();
  await expect(ui.treeItem("dropped.md")).toBeVisible();
  expect((await downloadActive(page)).text).toBe("# Dropped\n\nFrom the desktop.\n");

  // In focus mode too, where the tree is hidden.
  await page.keyboard.press("Control+Shift+F");
  await expect(ui.tree).toBeHidden();
  await dropFiles(ui.editor, [markdownFile("second.md", "# Second drop\n")]);
  await expect(ui.block("h1", "Second drop")).toBeVisible();
});

test("images dropped or pasted into a web document are embedded", async ({ page }) => {
  const ui = await openDoc(page, "First line\n");
  await dropFiles(ui.block("p", "First line"), [pngFile("dropped.png")]);
  await expect(ui.editor.locator(".md-image img")).toHaveCount(1);

  await caretAtEnd(page, ui.block("p", "First line"));
  await page.keyboard.press("Enter");
  await pasteFiles(page, [pngFile("pasted.png")]);
  await expect(ui.editor.locator(".md-image img")).toHaveCount(2);
  for (const img of await ui.editor.locator(".md-image img").all()) {
    await expect(img).toHaveJSProperty("complete", true);
    expect(await img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(2);
  }

  const { text } = await downloadActive(page);
  expect(text).toMatch(/!\[dropped\]\(data:image\/png;base64,[A-Za-z0-9+/=]+\)/);
  expect(text).toMatch(/!\[pasted\]\(data:image\/png;base64,[A-Za-z0-9+/=]+\)/);
});

test("an HTML block shows rendered, and double-click edits its source", async ({ page }) => {
  const ui = await openDoc(page);
  const block = ui.editor.locator(".md-html");
  await expect(block.locator("summary")).toHaveText("More");

  await block.dblclick();
  const field = ui.dialog.getByRole("textbox");
  await expect(field).toHaveValue("<details><summary>More</summary>Hidden part</details>");
  await field.fill("<details><summary>Less</summary>Shown part</details>");
  await ui.dialog.getByRole("button", { name: "Apply" }).click();

  await expect(block.locator("summary")).toHaveText("Less");
  expect((await downloadActive(page)).text).toBe(
    DOC.replace(
      "<details><summary>More</summary>Hidden part</details>",
      "<details><summary>Less</summary>Shown part</details>",
    ),
  );
});

test("the diagram viewer opens full screen, pans, zooms and closes", async ({ page }) => {
  const ui = await openDoc(page);
  const diagram = ui.editor.locator(".md-mermaid");
  await expect(diagram.locator("svg").first()).toBeVisible({ timeout: 15_000 });
  await diagram.hover();
  await diagram.getByRole("button", { name: "View diagram fullscreen" }).click();

  const viewer = page.getByRole("dialog", { name: "Fullscreen diagram viewer" });
  await expect(viewer).toBeVisible();
  const viewport = page.viewportSize() as { width: number; height: number };
  const frame = await viewer.boundingBox();
  expect(frame?.width).toBeGreaterThan(viewport.width * 0.9);
  expect(frame?.height).toBeGreaterThan(viewport.height * 0.8);
  const stage = viewer.locator(".md-viewer-stage svg");
  await expect(stage).toBeVisible();
  const box = async () => (await stage.boundingBox()) as { x: number; y: number; width: number };
  const fitted = await box();

  await viewer.getByRole("button", { name: "Zoom in" }).click();
  expect((await box()).width).toBeCloseTo(fitted.width * 1.2, 0);
  await viewer.getByRole("button", { name: "Zoom out" }).click();
  expect((await box()).width).toBeCloseTo(fitted.width, 0);

  const before = await box();
  const canvas = viewer.locator(".md-viewer-content");
  const centre = (await canvas.boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.move(centre.x + centre.width / 2, centre.y + centre.height / 2);
  await page.mouse.down();
  await page.mouse.move(centre.x + centre.width / 2 + 120, centre.y + centre.height / 2 + 60, {
    steps: 5,
  });
  await page.mouse.up();
  const panned = await box();
  expect(panned.x - before.x).toBeCloseTo(120, 0);
  expect(panned.y - before.y).toBeCloseTo(60, 0);

  await page.mouse.move(centre.x + centre.width / 2, centre.y + centre.height / 2);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await box()).width).toBeGreaterThan(fitted.width * 1.1);

  await viewer.getByRole("button", { name: "Reset view" }).click();
  expect((await box()).width).toBeCloseTo(fitted.width, 0);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
});

test("two browser tabs editing the same file see each other's saved edits", async ({
  page,
  context,
}) => {
  const ui = await openDoc(page, "# Shared\n\nfirst\n");
  const other = await context.newPage();
  await other.goto("./?file=notes.md");
  const otherUi = app(other);
  await expect(otherUi.block("p", "first")).toBeVisible();

  await caretAtEnd(page, ui.block("p", "first"));
  await page.keyboard.type(" from one");
  await expect(ui.status).toHaveText("Stored in browser");
  await expect(otherUi.block("p", "first from one")).toBeVisible();

  await caretAtEnd(other, otherUi.block("p", "first from one"));
  await other.keyboard.type(" and two");
  await expect(otherUi.status).toHaveText("Stored in browser");
  await expect(ui.block("p", "first from one and two")).toBeVisible();

  expect((await downloadActive(page)).text).toBe("# Shared\n\nfirst from one and two\n");
  await other.close();
});

test("closing the page with an edit not yet stored asks first", async ({ page }) => {
  const ui = await openDoc(page, "# Leave\n");
  // Hold writes so the edit stays unsaved while the page closes.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("held", "UnknownError");
    };
  });
  await caretAtEnd(page, ui.block("h1", "Leave"));
  await page.keyboard.type(" now");

  const dialog = new Promise<string>((resolve) =>
    page.once("dialog", (d) => {
      resolve(d.type());
      void d.dismiss();
    }),
  );
  await page.close({ runBeforeUnload: true });
  expect(await dialog).toBe("beforeunload");
});

test("nothing to store means no prompt on close", async ({ page }) => {
  await openDoc(page, "# Clean\n");
  let prompted = false;
  page.on("dialog", (d) => {
    prompted = true;
    void d.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  expect(prompted).toBe(false);
});

test("Export to PDF prints only the document, in the light theme, on A4", async ({
  page,
  browserName,
}) => {
  await page.addInitScript(() => localStorage.setItem("markdown-os-theme", "dark"));
  await openDoc(page);
  // Keep what the print dialog would print: the copy is removed once it closes.
  await page.evaluate(() => {
    window.print = () => {
      const copy = document.getElementById("print-root")?.cloneNode(true) as HTMLElement;
      copy.id = "print-root";
      setTimeout(() => document.body.append(copy));
    };
  });
  await page.getByRole("button", { name: "Open options menu" }).click();
  await page.getByRole("menuitem", { name: "Export to PDF" }).click();
  await expect(page.locator("#print-root .md-print h1")).toHaveText("Notes");

  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".top-bar")).toBeHidden();
  await expect(page.locator(".sidebar")).toBeHidden();
  const root = page.locator("#print-root");
  await expect(root).toHaveAttribute("data-theme", "light");
  expect(await contrastOf(root.locator("p").first())).toBeGreaterThan(12);

  test.skip(browserName !== "chromium", "page.pdf() is Chromium only");
  const pdf = readPdf(await page.pdf({ preferCSSPageSize: true }));
  for (const [width, height] of pdf.pages) {
    expect(width).toBeCloseTo(595, 0);
    expect(height).toBeCloseTo(842, 0);
  }
  // Words come out of the PDF as separate runs: compare without spaces.
  const words = pdf.text.replace(/\s/g, "");
  expect(words).toContain("Notes");
  expect(words).toContain("Sometextwithalinkandcode.");
  expect(words).toContain("Second");
  expect(pdf.text).not.toContain("Options");
  expect(pdf.links).toContain("https://example.com/page");
});

test("a wide table prints in a smaller font, breaking words only when nothing else fits", async ({
  page,
}) => {
  const words = ["Measurement", "Calibration", "Temperature", "Description", "Information"];
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const wide = [...words, ...words.slice(0, 3)];
  const table = [row(wide), row(wide.map(() => "-")), row(wide)].join("\n");
  const token = "x".repeat(400);
  await openDoc(page, `# Tables\n\n${table}\n\nThen:\n\n| a | b |\n| - | - |\n| ${token} | b |\n`);
  await page.evaluate(() => {
    window.print = () => {
      const copy = document.getElementById("print-root")?.cloneNode(true) as HTMLElement;
      setTimeout(() => document.body.append(copy));
    };
  });
  await page.getByRole("button", { name: "Open options menu" }).click();
  await page.getByRole("menuitem", { name: "Export to PDF" }).click();
  await expect(page.locator("#print-root table")).toHaveCount(2);
  // Lay the copy out as on paper: A4 minus the @page margins is 186 mm, 703 CSS px.
  await page.setViewportSize({ width: 703, height: 900 });
  await page.emulateMedia({ media: "print" });

  const layout = await page.locator("#print-root").evaluate((root) =>
    [...root.querySelectorAll("table")].map((table) => {
      const broken = [...table.querySelectorAll("th, td")].filter((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return range.getClientRects().length > 1;
      });
      return {
        fits: table.offsetWidth <= (table.parentElement?.clientWidth ?? 0),
        fontSize: Number.parseFloat(getComputedStyle(table).fontSize),
        broken: broken.length,
      };
    }),
  );
  const [shrunk, unbreakable] = layout;
  expect(shrunk).toMatchObject({ fits: true, broken: 0 });
  expect(shrunk?.fontSize).toBeLessThan(15);
  expect(unbreakable).toMatchObject({ fits: true });
  expect(unbreakable?.broken).toBeGreaterThan(0);
});

const THEMES = ["light", "dark", "dracula", "nord-light", "nord-dark", "lofi"];

for (const theme of THEMES) {
  test(`the ${theme} theme keeps text readable`, async ({ page }) => {
    await page.addInitScript((id) => localStorage.setItem("markdown-os-theme", id), theme);
    const ui = await openDoc(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    // WCAG AA: 4.5:1 for body-size text.
    const text = {
      paragraph: ui.block("p", "Some text"),
      heading: ui.block("h1", "Notes"),
      link: ui.editor.locator("a").first(),
      "inline code": ui.editor.locator("p code").first(),
      quote: ui.editor.locator("blockquote p"),
      "file in the tree": ui.treeItem("notes.md"),
      "active tab": ui.tabs.first(),
      status: ui.status,
      "contents entry": ui.toc.getByText("Second"),
    };
    for (const [name, locator] of Object.entries(text)) {
      expect(await contrastOf(locator), `${name} in ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
    await page.getByRole("button", { name: "New file" }).click();
    const create = page.getByRole("dialog").getByRole("button", { name: "Create" });
    expect(await contrastOf(create), `primary button in ${theme}`).toBeGreaterThanOrEqual(4.5);
  });
}
