import { rmSync, statSync } from "node:fs";
import { answerPrompt, app } from "../support/app.ts";
import { expect, test } from "../support/cli.ts";

test("lists markdown files only, folders first, and opens ?file= visibly", async ({
  page,
  folder,
  open,
}) => {
  folder.write("README.md", "# Readme\n");
  folder.write("docs/Guide.MD", "# Guide\n");
  folder.write("docs/deep/inner.markdown", "# Inner\n");
  folder.write("notes.txt", "not markdown");
  folder.write("node_modules/pkg/readme.md", "# Ignored\n");
  folder.write(".git/notes.md", "# Ignored\n");
  const { url } = await open();
  await page.goto(`${url}&file=docs%2Fdeep%2Finner.markdown`);
  const ui = app(page);

  // Folders read "▼ name" while expanded.
  await expect(ui.tree.getByRole("treeitem")).toHaveText([
    /docs$/,
    /deep$/,
    "inner.markdown",
    "Guide.MD",
    "README.md",
  ]);
  await expect(ui.block("h1", "Inner")).toBeVisible();
  await expect(ui.tabs).toHaveText(["inner.markdown"]);
  await expect(page).toHaveTitle("docs/deep/inner.markdown");
  await expect(ui.treeItem("inner.markdown")).toHaveAttribute("aria-current", "page");
});

test("viewing files and switching tabs never writes them", async ({ page, folder, open }) => {
  const original = "Title\n=====\n\n* item  \n*   other\n\nno final newline";
  folder.write("a.md", original);
  folder.write("b.md", "# B\r\n");
  const before = statSync(folder.path("a.md")).mtimeMs;
  const { url } = await open();
  await page.goto(url);
  const ui = app(page);

  await ui.treeItem("a.md").click();
  await expect(ui.block("h1", "Title")).toBeVisible();
  await ui.treeItem("b.md").click();
  await expect(ui.block("h1", "B")).toBeVisible();
  await ui.tabs.filter({ hasText: "a.md" }).click();
  await expect(ui.block("h1", "Title")).toBeVisible();
  await expect(ui.status).toHaveText("Loaded");

  expect(folder.read("a.md")).toBe(original);
  expect(folder.read("b.md")).toBe("# B\r\n");
  expect(statSync(folder.path("a.md")).mtimeMs).toBe(before);
});

test("creates, renames and deletes files on disk", async ({ page, folder, open }) => {
  folder.write("start.md", "# Start\n");
  const { url } = await open();
  await page.goto(url);
  const ui = app(page);

  await page.getByRole("button", { name: "New file" }).click();
  await expect(ui.dialog.getByRole("heading")).toHaveText("New file");
  await answerPrompt(page, "journal/today");
  await expect(ui.tabs).toHaveText(["today.md"]);
  await ui.editor.click();
  await page.keyboard.type("# Today");
  await expect(ui.status).toHaveText("Saved");
  await expect.poll(() => folder.read("journal/today.md")).toBe("# Today\n");

  await ui.treeItem("today.md").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await answerPrompt(page, "tomorrow.md");
  await expect(ui.treeItem("tomorrow.md")).toBeVisible();
  await expect(page).toHaveURL(/file=journal%2Ftomorrow\.md/);
  expect(folder.read("journal/tomorrow.md")).toBe("# Today\n");

  await ui.treeItem("tomorrow.md").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(ui.dialog).toContainText('Delete "tomorrow.md"? This cannot be undone.');
  await ui.dialog.getByRole("button", { name: "Delete" }).click();
  await expect(ui.tabs).toHaveCount(0);
  await expect(page.getByText("No file selected")).toBeVisible();
  await expect
    .poll(() => statSync(folder.path("journal/tomorrow.md"), { throwIfNoEntry: false }))
    .toBeUndefined();
});

test("files added and removed by other programs show up in the tree", async ({
  page,
  folder,
  open,
}) => {
  folder.write("a.md", "# A\n");
  const { url } = await open();
  await page.goto(url);
  const ui = app(page);
  await expect(ui.treeItem("a.md")).toBeVisible();

  folder.write("later/added.md", "# Added\n");
  await expect(ui.treeItem("added.md")).toBeVisible();
  rmSync(folder.path("a.md"));
  await expect(ui.treeItem("a.md")).toHaveCount(0);
});

test("file mode shows the one document, without tree or tabs", async ({ page, folder, open }) => {
  folder.write("notes/solo.md", "# Solo\n\nJust this file.\n");
  folder.write("notes/other.md", "# Other\n");
  const { url } = await open("notes/solo.md");
  await page.goto(url);
  const ui = app(page);

  await expect(ui.block("h1", "Solo")).toBeVisible();
  await expect(page).toHaveTitle("solo.md");
  await expect(ui.tree).toHaveCount(0);
  await expect(ui.tabs).toHaveCount(0);
});

test("images linked relative to the document render", async ({ page, folder, open }) => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mP8z8DwnwEIGGEMAD3sA/9jGvUZAAAAAElFTkSuQmCC",
    "base64",
  );
  folder.write("assets/pic.png", png);
  folder.write("a/b/deep.md", "# Deep\n\n![two by one](../../assets/pic.png)\n");
  const { url } = await open();
  await page.goto(`${url}&file=a%2Fb%2Fdeep.md`);

  const image = app(page).editor.getByRole("img", { name: "two by one" });
  await expect(image).toHaveJSProperty("naturalWidth", 2);
});
