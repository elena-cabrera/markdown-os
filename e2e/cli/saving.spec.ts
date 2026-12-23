import { app, caretAtEnd } from "../support/app.ts";
import { expect, test } from "../support/cli.ts";

test("an edit changes only its line, keeping the BOM and CRLF line endings", async ({
  page,
  folder,
  open,
}) => {
  const original =
    "\ufeff# Notes\r\n\r\nFirst   line with *emphasis*.\r\n\r\n*   loose bullet\r\n*   other\r\n\r\n| a | b |\r\n|---|:-:|\r\n| 1 | 2 |\r\n";
  folder.write("notes.md", original);
  const { url } = await open();
  await page.goto(`${url}&file=notes.md`);
  const ui = app(page);

  await caretAtEnd(page, ui.block("p", "First"));
  await page.keyboard.type(" Added.");
  await expect(ui.status).toHaveText("Saved");
  expect(folder.read("notes.md")).toBe(
    original.replace("*emphasis*.\r\n", "*emphasis*. Added.\r\n"),
  );
});

test("a clean document follows changes on disk; a dirty one asks first", async ({
  page,
  folder,
  open,
}) => {
  folder.write("live.md", "# Live\n\nFirst version.\n");
  const { url } = await open();
  await page.goto(`${url}&file=live.md`);
  const ui = app(page);
  await expect(ui.block("p", "First version.")).toBeVisible();

  folder.write("live.md", "# Live\n\nSecond version.\n");
  await expect(ui.block("p", "Second version.")).toBeVisible();
  await expect(ui.status).toHaveText("Reloaded from disk");

  // Typing and a change on disk race: whichever the app sees first, it asks exactly once.
  await caretAtEnd(page, ui.block("p", "Second version."));
  await page.keyboard.type(" Mine.");
  folder.write("live.md", "# Live\n\nTheirs.\n");
  await expect(ui.dialog).toBeVisible();
  const keep = ui.dialog.getByRole("button", { name: /Keep mine|Save My Changes/ });
  await keep.click();
  await expect(ui.status).toHaveText("Saved");
  await expect(ui.dialog).toBeHidden();
  expect(folder.read("live.md")).toBe("# Live\n\nSecond version. Mine.\n");
});

test("toggling a task checkbox writes [x]", async ({ page, folder, open }) => {
  folder.write("todo.md", "# Todo\n\n- [ ] write tests\n- [x] ship\n");
  const { url } = await open();
  await page.goto(`${url}&file=todo.md`);
  const ui = app(page);

  await ui.editor.getByRole("checkbox").first().click();
  await expect(ui.status).toHaveText("Saved");
  expect(folder.read("todo.md")).toBe("# Todo\n\n- [x] write tests\n- [x] ship\n");
});

test("editing a property rewrites only that key", async ({ page, folder, open }) => {
  const original =
    "---\ntitle: Draft\n# kept comment\nTags: [a, b]\nnested:\n  key: 1\n---\n\nBody.\n";
  folder.write("meta.md", original);
  const { url } = await open();
  await page.goto(`${url}&file=meta.md`);
  const ui = app(page);

  await page.getByRole("button", { name: "Edit property" }).first().click();
  await expect(ui.dialog.getByRole("heading")).toHaveText("Edit property");
  await ui.dialog.getByLabel("Value").fill("Final");
  await ui.dialog.getByRole("button", { name: "Save" }).click();
  await expect(ui.status).toHaveText("Saved");
  expect(folder.read("meta.md")).toBe(original.replace("title: Draft", "title: Final"));
});

test("a pasted image is stored under images/ and linked relative to the document", async ({
  page,
  folder,
  open,
}) => {
  folder.write("docs/shot.md", "# Shot\n\nPaste here\n");
  const { url } = await open();
  await page.goto(`${url}&file=docs%2Fshot.md`);
  const ui = app(page);

  await caretAtEnd(page, ui.block("p", "Paste here"));
  await page.evaluate(async () => {
    // A 1×1 PNG.
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      ),
      (c) => c.charCodeAt(0),
    );
    const data = new DataTransfer();
    data.items.add(new File([png], "image.png", { type: "image/png" }));
    const target = document.querySelector(".ProseMirror");
    target?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await expect(ui.status).toHaveText("Saved");
  const saved = folder.read("docs/shot.md");
  const src = /!\[[^\]]*\]\((\.\.\/images\/image-\d{8}-\d{6}-\d{6}\.png)\)/.exec(saved)?.[1];
  expect(src, saved).toBeTruthy();
  const image = ui.editor.getByRole("img", { name: "image" });
  await expect(image).toHaveJSProperty("complete", true);
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
});
