import { expect, type Locator, type Page } from "@playwright/test";

const mac = process.platform === "darwin";

/** "Mod" in the app's shortcuts: Cmd on macOS, Ctrl elsewhere. */
export const MOD = mac ? "Meta" : "Control";
/** Keys that move the caret to the end of the line, and select to its start. */
export const LINE_END = mac ? "Meta+ArrowRight" : "End";
export const SELECT_TO_LINE_START = mac ? "Meta+Shift+ArrowLeft" : "Shift+Home";

/** Locators for the parts of the app a user looks at. */
export function app(page: Page) {
  const editor = page.locator(".ProseMirror");
  return {
    editor,
    status: page.getByRole("status"),
    tabs: page.getByRole("tab"),
    tree: page.getByRole("tree", { name: "Files" }),
    treeItem: (name: string) =>
      page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name, exact: true }),
    dialog: page.getByRole("dialog"),
    toolbar: (title: string) => page.getByRole("button", { name: title, exact: true }),
    toc: page.getByRole("navigation", { name: "Contents" }),
    /** The editable block whose text contains `text`. */
    block: (selector: string, text: string) => editor.locator(selector, { hasText: text }),
  };
}

/** Put the caret at the end of `block`'s text. */
export async function caretAtEnd(page: Page, block: Locator): Promise<void> {
  await block.click();
  await page.keyboard.press(LINE_END);
}

/** Answer a form dialog: fill its first field and submit. */
export async function answerPrompt(page: Page, value: string): Promise<void> {
  const field = page.getByRole("dialog").getByRole("textbox").first();
  await expect(field).toBeFocused();
  await field.fill(value);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
}
