import { readdirSync, readFileSync } from "node:fs";
import { app } from "../support/app.ts";
import { expect, test } from "../support/cli.ts";
import { dropFiles, markdownFile, PNG, pasteFiles, pngFile } from "../support/files.ts";

/** Drop and paste tests, defined once and run in each engine by the specs that import this. */
export function droppingTests(): void {
  test("a markdown file dropped on a folder workspace is written into it and opened", async ({
    page,
    folder,
    open,
  }) => {
    folder.write("a.md", "# A\n");
    const { url } = await open();
    await page.goto(`${url}&file=a.md`);
    const ui = app(page);
    await expect(ui.block("h1", "A")).toBeVisible();

    await dropFiles(ui.editor, [markdownFile("dropped.md", "# Dropped\r\n\r\nKept as is.\r\n")]);
    await expect(ui.tabs.filter({ hasText: "dropped.md" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(ui.block("h1", "Dropped")).toBeVisible();
    await expect(ui.treeItem("dropped.md")).toBeVisible();
    expect(folder.read("dropped.md")).toBe("# Dropped\r\n\r\nKept as is.\r\n");
  });

  test("a markdown file dropped on a single open file replaces its text once confirmed", async ({
    page,
    folder,
    open,
  }) => {
    folder.write("notes/only.md", "# Only\n");
    const { url } = await open("notes/only.md");
    await page.goto(url);
    const ui = app(page);
    await expect(ui.block("h1", "Only")).toBeVisible();

    await dropFiles(ui.editor, [markdownFile("dropped.md", "# Dropped\n")]);
    await expect(ui.dialog).toContainText('Replace the text of "only.md" with "dropped.md"?');
    await ui.dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(ui.block("h1", "Only")).toBeVisible();
    expect(folder.read("notes/only.md")).toBe("# Only\n");

    await dropFiles(ui.editor, [markdownFile("dropped.md", "# Dropped\n")]);
    await ui.dialog.getByRole("button", { name: "Replace" }).click();
    await expect(ui.block("h1", "Dropped")).toBeVisible();
    await expect(ui.status).toHaveText("Markdown imported");
    expect(folder.read("notes/only.md")).toBe("# Dropped\n");
  });

  test("dropped and pasted images are stored under images/ and linked", async ({
    page,
    folder,
    open,
  }) => {
    folder.write("pics.md", "Drop here\n");
    const { url } = await open();
    await page.goto(`${url}&file=pics.md`);
    const ui = app(page);
    const paragraph = ui.block("p", "Drop here");
    await expect(paragraph).toBeVisible();

    await dropFiles(paragraph, [pngFile("dropped.png")]);
    await expect(ui.editor.locator(".md-image img")).toHaveCount(1);
    await ui.editor.press("End");
    await pasteFiles(page, [pngFile("pasted.png")]);
    await expect(ui.editor.locator(".md-image img")).toHaveCount(2);
    for (const img of await ui.editor.locator(".md-image img").all()) {
      await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(2);
    }

    await expect(ui.status).toHaveText("Saved");
    const stored = readdirSync(folder.path("images")).sort();
    expect(stored).toHaveLength(2);
    for (const name of stored) expect(readFileSync(folder.path(`images/${name}`))).toEqual(PNG);
    const text = folder.read("pics.md");
    for (const name of stored) expect(text).toContain(`](images/${name})`);
  });
}
