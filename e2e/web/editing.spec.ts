import { expect, type Page, test } from "@playwright/test";
import { answerPrompt, app, LINE_END, MOD, SELECT_TO_LINE_START } from "../support/app.ts";
import { downloadActive } from "../support/web.ts";

/** A new empty document, focused. */
async function blank(page: Page) {
  await page.goto("./");
  const ui = app(page);
  await page.getByRole("button", { name: "New file" }).click();
  await answerPrompt(page, "scratch");
  await expect(ui.tabs.filter({ hasText: "scratch.md" })).toHaveAttribute("aria-selected", "true");
  await ui.editor.click();
  return ui;
}

test("markdown typed as you write becomes formatting", async ({ page }) => {
  const ui = await blank(page);
  await page.keyboard.type("## Plan\n");
  await page.keyboard.type("Some **bold**, _soft_ and `code` in snake_case and 2*3*4.\n");
  await page.keyboard.type("> quoted\n\n");
  await page.keyboard.type("- [ ] first task\n\n");
  await page.keyboard.type("3. third\nfourth\n\n");
  await page.keyboard.type("Done");

  await expect(ui.editor.locator("h2")).toHaveText("Plan");
  await expect(ui.editor.locator("strong")).toHaveText("bold");
  await expect(ui.editor.locator("em")).toHaveText("soft");
  await expect(ui.editor.locator("p code")).toHaveText("code");
  await expect(ui.editor.getByRole("checkbox")).not.toBeChecked();
  await expect(ui.status).toHaveText("Stored in browser");
  expect((await downloadActive(page)).text).toBe(
    [
      "## Plan",
      "",
      // New emphasis is written with `*`; a literal `*` that could open emphasis is escaped.
      "Some **bold**, *soft* and `code` in snake_case and 2\\*3\\*4.",
      "",
      "> quoted",
      "",
      "- [ ] first task",
      "",
      "3. third",
      "4. fourth",
      "",
      "Done",
      "",
    ].join("\n"),
  );
});

test("shortcuts, the toolbar and undo act on the selection", async ({ page }) => {
  const ui = await blank(page);
  await page.keyboard.type("make this loud");
  await page.keyboard.press(SELECT_TO_LINE_START);
  await page.keyboard.press(`${MOD}+b`);
  await expect(ui.editor.locator("strong")).toHaveText("make this loud");
  await expect(ui.toolbar("Bold")).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press(`${MOD}+Alt+1`);
  await expect(ui.editor.locator("h1")).toHaveText("make this loud");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(ui.editor.locator("h1")).toHaveCount(0);
  await expect(ui.editor.locator("p strong")).toHaveText("make this loud");

  await page.keyboard.press(LINE_END);
  await page.keyboard.press("Enter");
  await ui.toolbar("Checklist").click();
  await expect(ui.editor.locator("li", { hasText: "Task" })).toBeVisible();
  await ui.toolbar("Insert divider").click();
  await expect(ui.editor.locator("hr")).toHaveCount(1);
});

test("tables: insert, type across cells, add a row", async ({ page }) => {
  const ui = await blank(page);
  await ui.toolbar("Insert table").click();
  await page.keyboard.type("Name");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Qty");
  await page.keyboard.press("Tab");
  await page.keyboard.type("apples");
  await page.keyboard.press("Tab");
  await page.keyboard.type("3");
  await page.getByRole("button", { name: "Add row below" }).click();
  await expect(page.getByText("3 rows")).toBeVisible();

  await expect(ui.status).toHaveText("Stored in browser");
  expect((await downloadActive(page)).text).toBe(
    "| Name | Qty |\n| --- | --- |\n| apples | 3 |\n|  |  |\n",
  );
});

test("mermaid and math render, and stay source on disk", async ({ page }) => {
  const ui = await blank(page);
  await ui.toolbar("Insert Mermaid diagram").click();
  const diagram = ui.editor.locator(".md-mermaid svg[aria-roledescription]");
  await expect(diagram).toBeVisible();
  await expect(diagram).toContainText("Start");
  await ui.toolbar("Math equation").click();
  await expect(ui.editor.locator(".katex-display")).toBeVisible();

  await expect(ui.status).toHaveText("Stored in browser");
  const { text } = await downloadActive(page);
  expect(text).toContain("```mermaid\ngraph TD\n  A[Start] --> B[End]\n```");
  expect(text).toContain("$$\nx^2 + y^2 = z^2\n$$");
});

test("a pasted image is embedded in the document", async ({ page }) => {
  const ui = await blank(page);
  await page.evaluate(() => {
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      ),
      (c) => c.charCodeAt(0),
    );
    const data = new DataTransfer();
    data.items.add(new File([png], "image.png", { type: "image/png" }));
    document
      .querySelector(".ProseMirror")
      ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await expect(ui.editor.getByRole("img")).toHaveJSProperty("naturalWidth", 1);
  await expect(ui.status).toHaveText("Stored in browser");
  expect((await downloadActive(page)).text).toMatch(/^!\[[^\]]*\]\(data:image\/png;base64,iVBOR/);
});
