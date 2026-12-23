import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { editorText, mountApp } from "./mount-app.ts";

const tabs = () => [...document.querySelectorAll(".tab")].map((tab) => tab.textContent?.trim());
const closeButton = (name: string) =>
  [...document.querySelectorAll(".tab")]
    .find((tab) => tab.querySelector(".tab-name")?.textContent === name)
    ?.querySelector(".tab-close") as HTMLElement;

describe("tabs and file tree", () => {
  test("opens files from the tree as tabs, marks edits dirty and saves them", async () => {
    const { platform } = await mountApp({ "a.md": "# A\n", "notes/b.md": "# B\n" });
    await expect.element(page.getByText("No file selected")).toBeVisible();

    await page.getByRole("treeitem", { name: "a.md" }).click();
    await page.getByRole("treeitem", { name: "b.md" }).click();
    await expect.poll(tabs).toEqual(["a.md×", "b.md×"]);
    await expect
      .element(page.getByRole("tab", { name: "b.md" }))
      .toHaveAttribute("aria-selected", "true");

    await userEvent.type(editorText(), " more");
    await expect.element(page.getByLabelText("Unsaved changes")).toBeVisible();
    await expect.poll(() => platform.text("notes/b.md"), { timeout: 3000 }).toBe("# B\n more");
    await expect.element(page.getByLabelText("Unsaved changes")).not.toBeInTheDocument();
    expect(document.title).toBe("notes/b.md");
  });

  test("Ctrl+Tab cycles tabs and the close button closes one", async () => {
    await mountApp({ "a.md": "A", "b.md": "B", "c.md": "C" });
    for (const name of ["a.md", "b.md", "c.md"]) await page.getByRole("treeitem", { name }).click();
    await expect
      .element(page.getByRole("tab", { name: "c.md" }))
      .toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{Control>}{Tab}{/Control}");
    await expect
      .element(page.getByRole("tab", { name: "a.md" }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Control>}{Shift>}{Tab}{/Shift}{/Control}");
    await expect
      .element(page.getByRole("tab", { name: "c.md" }))
      .toHaveAttribute("aria-selected", "true");

    await page.elementLocator(closeButton("c.md")).click();
    await expect.poll(tabs).toEqual(["a.md×", "b.md×"]);
    await expect
      .element(page.getByRole("tab", { name: "b.md" }))
      .toHaveAttribute("aria-selected", "true");
  });

  test("Delete or Backspace closes the focused tab, and the tab list holds only tabs", async () => {
    await mountApp({ "a.md": "A", "b.md": "B" });
    for (const name of ["a.md", "b.md"]) await page.getByRole("treeitem", { name }).click();
    const list = document.querySelector("[role=tablist]") as HTMLElement;
    const exposed = [...list.querySelectorAll("button, [role]")].filter(
      (el) => !el.closest("[aria-hidden=true]") && el.closest("[role=tab]") === null,
    );
    expect(exposed).toEqual([]);

    (document.querySelector("[role=tab][aria-selected=true]") as HTMLElement).focus();
    await userEvent.keyboard("{Delete}");
    await expect.poll(tabs).toEqual(["a.md×"]);
    expect(document.activeElement?.textContent).toBe("a.md");

    await userEvent.keyboard("{Backspace}");
    await expect.poll(tabs).toEqual([]);
    expect(document.querySelector(".tabs-bar")?.getAttribute("role")).toBeNull();
  });

  test("search filters the tree by name and says when nothing matches", async () => {
    await mountApp({ "alpha.md": "", "docs/beta.md": "", "docs/gamma.md": "" });
    const search = page.getByPlaceholder("Search files...");

    await search.fill("BET");
    await expect.element(page.getByRole("treeitem", { name: "beta.md" })).toBeVisible();
    await expect.element(page.getByRole("treeitem", { name: "gamma.md" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("treeitem", { name: "alpha.md" })).not.toBeInTheDocument();

    await search.fill("zzz");
    await expect.element(page.getByText("No matching files")).toBeVisible();
  });

  test("a dirty tab asks before reloading an external change", async () => {
    const { platform } = await mountApp({ "a.md": "one" });
    await page.getByRole("treeitem", { name: "a.md" }).click();
    platform.holdWrites = true;
    await userEvent.type(editorText(), " mine");
    platform.externalWrite("a.md", "theirs");
    platform.emit({ type: "doc-changed", path: "a.md" });

    await expect
      .element(page.getByRole("dialog", { name: "External Change Detected" }))
      .toBeVisible();
    await page.getByRole("button", { name: "Reload" }).click();
    await expect.poll(() => editorText().value).toBe("theirs");
    platform.holdWrites = false;
    platform.release();
  });
});

describe("dialogs", () => {
  test("confirm traps focus, Escape cancels and focus goes back", async () => {
    const { app } = await mountApp({ "a.md": "" });
    const opener = page.getByRole("button", { name: "New file" }).element() as HTMLElement;
    opener.focus();
    const answer = app.dialogs.confirm({ title: "Sure?", message: "Really?", confirmLabel: "Yes" });

    await expect.element(page.getByRole("button", { name: "Yes" })).toHaveFocus();
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: "Yes" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(await answer).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  test("Enter submits a form from a field; in a multiline field it needs Mod", async () => {
    const { app } = await mountApp({ "a.md": "" });
    const answer = app.dialogs.form({
      title: "Insert",
      fields: [
        { name: "name", label: "Name", value: "x" },
        { name: "body", label: "Body", multiline: true },
      ],
      submitLabel: "Insert",
    });

    await expect.element(page.getByRole("textbox", { name: "Name" })).toHaveFocus();
    await userEvent.keyboard("y");
    await userEvent.tab();
    await userEvent.keyboard("line 1{Enter}line 2");
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await answer).toEqual({ name: "y", body: "line 1\nline 2" });
  });
});

describe("menus and find", () => {
  test("Esc closes a menu opened with the mouse, wherever focus is", async () => {
    await mountApp({ "a.md": "" });
    await page.getByRole("treeitem", { name: "a.md" }).click();
    await page.getByRole("button", { name: "Open options menu" }).click();
    await expect.element(page.getByRole("menu", { name: "Options" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu", { name: "Options" })).not.toBeInTheDocument();

    editorText().focus();
    await page.getByRole("button", { name: "Text formatting", exact: true }).click();
    await expect.element(page.getByRole("menu", { name: "Text formatting options" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("menu", { name: "Text formatting options" }))
      .not.toBeInTheDocument();
  });

  test("theme list works from the keyboard and persists the choice", async () => {
    await mountApp({ "a.md": "" });
    await page.getByRole("button", { name: "Open options menu" }).click();
    (page.getByRole("menuitem", { name: /Select theme/ }).element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("option", { name: "Default Light" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(page.getByRole("option", { name: "Lofi" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(document.documentElement.dataset.theme).toBe("lofi");
    expect(localStorage.getItem("markdown-os-theme")).toBe("lofi");
    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: /Select theme/ })).toHaveFocus();
  });

  test("theme swatches show each theme's own colour tokens", async () => {
    await mountApp({ "a.md": "" });
    await page.getByRole("button", { name: "Open options menu" }).click();
    await page.getByRole("menuitem", { name: /Select theme/ }).click();
    const options = [...document.querySelectorAll<HTMLElement>("[role=option]")];
    expect(options).toHaveLength(6);
    const probe = document.createElement("span");
    document.body.append(probe);
    const asRgb = (color: string) => {
      probe.style.color = color;
      return getComputedStyle(probe).color;
    };
    for (const option of options) {
      const id = option.dataset.themeId as string;
      document.documentElement.dataset.theme = id;
      const token = (name: string) =>
        asRgb(getComputedStyle(document.documentElement).getPropertyValue(name));
      const accent = token("--accent") === token("--text") ? "--text-muted" : "--accent";
      const dots = [...option.querySelectorAll(".swatch > span")].map(
        (dot) => getComputedStyle(dot).backgroundColor,
      );
      expect(dots, id).toEqual(["--bg", "--text", accent, "--border"].map(token));
    }
    probe.remove();
  });

  test("Mod+F opens find with focus and counts matches", async () => {
    await mountApp({ "a.md": "cat dog cat" });
    await page.getByRole("treeitem", { name: "a.md" }).click();
    await userEvent.keyboard("{Meta>}f{/Meta}cat");
    await expect
      .element(page.getByRole("textbox", { name: "Find in document" }))
      .toHaveValue("cat");
    await expect.element(page.getByText("1 of 2")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("2 of 2")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("textbox", { name: "Find in document" }))
      .not.toBeInTheDocument();
  });
});
