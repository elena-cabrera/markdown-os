import { expect, test } from "@playwright/test";
import { answerPrompt, app, caretAtEnd } from "../support/app.ts";
import { downloadActive, seedBrowserStorage } from "../support/web.ts";

const WELCOME = `# Welcome to Markdown-OS Web

This free web workspace saves markdown files in this browser.

- Create files from the sidebar
- Edit with the same Markdown-OS WYSIWYG editor
- Export PDFs from the actions menu

Your local CLI and desktop app still save directly to your filesystem.
`;

test("a first visit seeds Welcome.md and opens it", async ({ page }) => {
  await page.goto("./");
  const ui = app(page);

  await expect(ui.block("h1", "Welcome to Markdown-OS Web")).toBeVisible();
  await expect(page).toHaveURL(/\?file=Welcome\.md$/);
  await expect(page).toHaveTitle("Welcome.md");
  await expect(ui.status).toHaveText("Loaded");
  await expect(ui.tabs).toHaveText(["Welcome.md"]);
  await expect(page.getByRole("button", { name: "Import markdown files" })).toBeVisible();
  expect(await downloadActive(page)).toEqual({ name: "Welcome.md", text: WELCOME });
});

test("documents stored by v1 open, and a missing ?file= falls back to the first", async ({
  page,
}) => {
  await seedBrowserStorage(page, { "b.md": "# Bee\n", "notes/a.md": "# From v1\n\nKept.\n" });
  await page.goto("./?file=gone.md");
  const ui = app(page);

  await expect(ui.block("h1", "From v1")).toBeVisible();
  await expect(page).toHaveURL(/\?file=notes%2Fa\.md$/);
  await expect(ui.tree.getByRole("treeitem")).toHaveText([/notes$/, "a.md", "b.md"]);
});

test("edits, new files and folder renames persist across reloads", async ({ page }) => {
  await page.goto("./");
  const ui = app(page);
  await caretAtEnd(page, ui.block("p", "This free web workspace"));
  await page.keyboard.type(" Edited.");
  await expect(ui.status).toHaveText("Stored in browser");

  await page.getByRole("button", { name: "New file" }).click();
  await answerPrompt(page, "drafts/idea");
  await expect(ui.tabs).toHaveText(["Welcome.md", "idea.md"]);
  await ui.editor.click();
  await page.keyboard.type("Draft text");
  await expect(ui.status).toHaveText("Stored in browser");

  await ui.treeItem("drafts").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await answerPrompt(page, "ideas");
  await expect(page).toHaveURL(/\?file=ideas%2Fidea\.md$/);
  await expect(ui.tabs.filter({ hasText: "idea.md" })).toHaveAttribute("aria-selected", "true");

  await page.reload();
  await expect(ui.block("p", "Draft text")).toBeVisible();
  await ui.treeItem("Welcome.md").click();
  await expect(ui.block("p", "saves markdown files in this browser. Edited.")).toBeVisible();
  expect((await downloadActive(page)).text).toBe(
    WELCOME.replace("in this browser.\n", "in this browser. Edited.\n"),
  );
});

test("Import adds markdown files and skips the rest", async ({ page }) => {
  await page.goto("./");
  const ui = app(page);
  await expect(ui.status).toHaveText("Loaded");

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import markdown files" }).click();
  await (await chooser).setFiles([
    { name: "imported.md", mimeType: "text/markdown", buffer: Buffer.from("# Imported\r\n") },
    { name: "photo.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) },
  ]);

  await expect(ui.block("h1", "Imported")).toBeVisible();
  await expect(ui.status).toHaveText("Markdown imported");
  await expect(ui.tree.getByRole("treeitem")).toHaveText(["imported.md", "Welcome.md"]);
  expect(await downloadActive(page)).toEqual({ name: "imported.md", text: "# Imported\r\n" });
});

test("a 16th tab is refused", async ({ page }) => {
  const files = Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => [`f${String(i).padStart(2, "0")}.md`, `# ${i}\n`]),
  );
  await seedBrowserStorage(page, files);
  await page.goto("./");
  const ui = app(page);
  for (let i = 1; i < 15; i++) {
    await ui.treeItem(`f${String(i).padStart(2, "0")}.md`).click();
    await expect(ui.tabs).toHaveCount(i + 1);
  }
  await ui.treeItem("f15.md").click();
  await expect(ui.status).toHaveText("Close a tab to open more files");
  await expect(ui.tabs).toHaveCount(15);
});
