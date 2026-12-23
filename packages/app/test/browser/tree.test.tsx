import { describe, expect, test } from "vitest";
import { page, server, userEvent } from "vitest/browser";
import { mountApp } from "./mount-app.ts";

/** 20,000 files: 100 folders of 200 notes. */
function bigFolder(): Record<string, string> {
  const files: Record<string, string> = {};
  for (let folder = 0; folder < 100; folder++)
    for (let note = 0; note < 200; note++)
      files[`f${String(folder).padStart(3, "0")}/n${String(note).padStart(3, "0")}.md`] = "";
  return files;
}

const items = () => document.querySelectorAll('.file-tree [role="treeitem"]');
const tree = () => document.querySelector(".file-tree") as HTMLElement;

describe("a folder with 20,000 files", () => {
  test("renders the rows in view, not one per file, and every row on the way when scrolled", async () => {
    await mountApp(bigFolder());
    await expect.element(page.getByRole("treeitem", { name: "n000.md" }).first()).toBeVisible();
    expect(items().length).toBeLessThan(150);

    tree().scrollTop = tree().scrollHeight;
    await expect.element(page.getByRole("treeitem", { name: "n199.md" }).last()).toBeVisible();
    expect(items().length).toBeLessThan(150);
    const last = [...items()].at(-1);
    expect(last?.getAttribute("aria-level")).toBe("2");
    expect(last?.getAttribute("aria-posinset")).toBe("200");
    expect(last?.getAttribute("aria-setsize")).toBe("200");
  });

  test("search finds a file deep in the list", async () => {
    await mountApp(bigFolder());
    await page.getByPlaceholder("Search files...").fill("n150");
    await expect.element(page.getByRole("treeitem", { name: "f000" })).toBeVisible();
    expect(items().length).toBeLessThan(150);
    tree().scrollTop = tree().scrollHeight;
    await expect.element(page.getByRole("treeitem", { name: "f099" })).toBeVisible();
    expect([...items()].at(-1)?.textContent).toBe("n150.md");
  });

  test("the open file's row is scrolled into view", async () => {
    const { app } = await mountApp(bigFolder());
    await app.workspace.open("f080/n120.md");
    const current = () => document.querySelector<HTMLElement>('.file-tree [aria-current="page"]');
    await expect.poll(() => current()?.textContent).toBe("n120.md");
    const box = (current() as HTMLElement).getBoundingClientRect();
    const view = tree().getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(view.top);
    expect(box.bottom).toBeLessThanOrEqual(view.bottom);
  });

  // WebKit leaves buttons out of the Tab order unless the user turns that on in its settings.
  test.skipIf(server.browser === "webkit")(
    "Tab walks the rows past the ones first rendered",
    async () => {
      await mountApp(bigFolder());
      (document.querySelector('.file-tree [role="treeitem"]') as HTMLElement).focus();
      for (let i = 0; i < 120; i++) await userEvent.keyboard("{Tab}");
      // From f000 through its notes n000.md to n119.md.
      expect(document.activeElement?.textContent).toBe("n119.md");
    },
  );
});

describe("focus in the tree", () => {
  const focusedRow = () => document.activeElement?.textContent;

  async function menuOn(name: string, item: "Rename" | "Delete") {
    const row = page.getByRole("treeitem", { name, exact: true });
    await row.click();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: item }).click();
  }

  test("returns to the renamed row after Rename", async () => {
    await mountApp({ "a.md": "", "b.md": "", "c.md": "" });
    await menuOn("b.md", "Rename");
    const field = page.getByRole("textbox", { name: "Name" });
    await field.fill("b2.md");
    await userEvent.keyboard("{Enter}");
    await expect.poll(focusedRow).toBe("b2.md");
  });

  test("returns to the row after a cancelled Rename", async () => {
    await mountApp({ "a.md": "", "b.md": "" });
    await menuOn("b.md", "Rename");
    await userEvent.keyboard("{Escape}");
    await expect.poll(focusedRow).toBe("b.md");
  });

  test("goes to the row that took the deleted one's place, else the one before", async () => {
    await mountApp({ "a.md": "", "b.md": "", "c.md": "" });
    await menuOn("b.md", "Delete");
    await page.getByRole("button", { name: "Delete" }).click();
    await expect.poll(focusedRow).toBe("c.md");
    await menuOn("c.md", "Delete");
    await page.getByRole("button", { name: "Delete" }).click();
    await expect.poll(focusedRow).toBe("a.md");
  });

  const alert = () => document.querySelector('[role="dialog"]');

  /** The alert keeps focus until a key closes it, then the row has it again. */
  async function closeAlert(key: string, row: string) {
    await expect.poll(() => alert()?.textContent ?? "").toContain("Could not");
    expect(alert()?.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard(key);
    await expect.poll(alert).toBe(null);
    await expect.poll(focusedRow).toBe(row);
  }

  test.each([
    ["a.md", "{Enter}"],
    ["b.txt", "{Escape}"],
  ])("stays on the alert of a failed Rename to %j until it closes", async (name, key) => {
    await mountApp({ "a.md": "", "b.md": "", "c.md": "" });
    await menuOn("b.md", "Rename");
    await page.getByRole("textbox", { name: "Name" }).fill(name);
    await userEvent.keyboard("{Enter}");
    await closeAlert(key, "b.md");
  });

  test("stays on the alert of a failed Delete until it closes", async () => {
    const { platform } = await mountApp({ "a.md": "", "b.md": "", "c.md": "" });
    await menuOn("b.md", "Delete");
    platform.externalDelete("b.md");
    await page.getByRole("button", { name: "Delete" }).click();
    await closeAlert("{Escape}", "b.md");
  });

  // WebKit scrolls a focused row back into view, so there it does not leave the view this way.
  test.skipIf(server.browser === "webkit")(
    "stays on its row when rows are added above it while it is out of view",
    async () => {
      const { app, platform } = await mountApp(bigFolder());
      const row = page.getByRole("treeitem", { name: "n020.md" }).first();
      await expect.element(row).toBeVisible();
      (row.element() as HTMLElement).focus();
      expect(focusedRow()).toBe("n020.md");
      tree().scrollTop = tree().scrollHeight;
      const rendered = () => [...tree().querySelectorAll<HTMLElement>("[data-row]")];
      // The window has moved to the end: the focused row is out of view.
      await expect
        .poll(() => rendered().filter((li) => Number(li.dataset.row) > 20000).length)
        .toBeGreaterThan(1);
      for (let i = 0; i < 5; i++) platform.externalWrite(`f000/m00${i}.md`, "");
      await app.workspace.refreshFiles();
      await expect
        .poll(() => document.querySelector('[data-row="26"]')?.textContent)
        .toBe("n020.md");
      expect(focusedRow()).toBe("n020.md");
      for (let i = 0; i < 5; i++) platform.externalDelete(`f000/m00${i}.md`);
      await app.workspace.refreshFiles();
      await expect.poll(() => items().length).toBeLessThan(150);
      expect(focusedRow()).toBe("n020.md");
    },
  );
});

describe("a folder name too long for the sidebar", () => {
  const long = "a folder with a name so long that it would need two lines in the sidebar";
  const frame = () => new Promise(requestAnimationFrame);

  test("stays on one line, as high as any row, with its path as the tooltip", async () => {
    await mountApp({ "notes/one.md": "", [`${long}/inner.md`]: "", "root.md": "" });
    const folder = page.getByRole("treeitem", { name: long });
    await expect.element(folder).toBeVisible();
    await expect.element(folder).toHaveAttribute("data-tooltip", long);
    const heights = [...items()].map((item) => item.getBoundingClientRect().height);
    expect(new Set(heights).size, heights.join()).toBe(1);
    expect(tree().scrollWidth).toBe(tree().clientWidth);
  });

  test("the tree comes to rest wherever it is scrolled to", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 400; i++) files[`${String(i).padStart(3, "0")} ${long}/note.md`] = "";
    await mountApp(files);
    await expect.element(page.getByRole("treeitem", { name: "note.md" }).first()).toBeVisible();
    let changes = 0;
    const observer = new MutationObserver((records) => {
      changes += records.length;
    });
    observer.observe(tree(), { childList: true, subtree: true, attributes: true });
    for (let top = 3000; top < 4000; top += 37) {
      tree().scrollTop = top;
      for (let i = 0; i < 3; i++) await frame();
      changes = 0;
      for (let i = 0; i < 3; i++) await frame();
      expect(changes, `at ${top}`).toBe(0);
      expect(tree().scrollTop).toBe(top);
    }
    observer.disconnect();
  });
});
