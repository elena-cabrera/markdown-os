import { readFileSync } from "node:fs";
import { app, caretAtEnd, MOD } from "../support/app.ts";
import { expect, test } from "../support/cli.ts";

const CORPUS = new URL("../../packages/editor/test/corpus/", import.meta.url);

/** Real files, with CRLF, a BOM, mixed line endings and odd whitespace among them. */
const FILES = [
  "readme-v1.md",
  "claude-v1.md",
  "example-template-v1.md",
  "constructs-crlf.md",
  "bom-crlf.md",
  "mixed-eol.md",
  "whitespace.md",
  "doc-100k.md",
];

for (const name of FILES) {
  test(`an edit undone in ${name} saves the file byte for byte`, async ({ page, folder, open }) => {
    const original = readFileSync(new URL(name, CORPUS));
    folder.write(name, original);
    const { url } = await open();
    await page.goto(`${url}&file=${encodeURIComponent(name)}`);
    const ui = app(page);

    await caretAtEnd(page, ui.editor.locator("p").first());
    await page.keyboard.type("x");
    await expect(ui.status).toHaveText("Saved");
    expect(folder.read(name)).not.toBe(original.toString("utf8"));
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(() => readFileSync(folder.path(name)).equals(original)).toBe(true);
  });
}
