import { expect, test } from "@playwright/test";
import { app, MOD } from "../support/app.ts";
import { seedBrowserStorage } from "../support/web.ts";

const LONG = [
  "# Guide",
  "",
  ...Array.from({ length: 12 }, (_, i) =>
    [
      `## Part ${i + 1}`,
      "",
      `Needle in **part ${i + 1}**.`,
      "",
      "Filler text. ".repeat(80),
      "",
    ].join("\n"),
  ),
].join("\n");

test.beforeEach(async ({ page }) => {
  await seedBrowserStorage(page, { "guide.md": LONG });
  await page.goto("./?file=guide.md");
  await expect(app(page).block("h1", "Guide")).toBeVisible();
});

test("find counts matches across formatting, steps through them and closes with Esc", async ({
  page,
}) => {
  const ui = app(page);
  // Matches are counted from the caret: start before all of them.
  await ui.block("h1", "Guide").click();
  await page.keyboard.press(`${MOD}+f`);
  const input = page.getByRole("textbox", { name: "Find in document" });
  await expect(input).toBeFocused();
  await input.fill("needle in part 1");
  const count = page.locator(".find-count");
  // "part 1" is bold, so the match crosses a formatting boundary; parts 10–12 match too.
  await expect(count).toHaveText("1 of 4");
  await page.keyboard.press("Enter");
  await expect(count).toHaveText("2 of 4");
  await page.keyboard.press("Shift+Enter");
  await expect(count).toHaveText("1 of 4");
  await input.fill("no such text");
  await expect(count).toHaveText("0 results");

  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await expect(ui.editor).toBeFocused();
});

test("the contents list follows the document and scrolls to a heading", async ({ page }) => {
  const ui = app(page);
  await expect(ui.toc.getByRole("link")).toHaveCount(13);
  await ui.toc.getByRole("link", { name: "Part 9", exact: true }).click();
  await expect(ui.block("h2", "Part 9")).toBeInViewport();
  await expect(ui.toc.getByRole("link", { name: "Part 9", exact: true })).toHaveAttribute(
    "aria-current",
    "location",
  );
});

test("a theme applies at once and is remembered", async ({ page }) => {
  await page.getByRole("button", { name: "Open options menu" }).click();
  await page.getByRole("menuitem", { name: /Select theme/ }).click();
  await page.getByRole("option", { name: "Nord Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "nord-dark");
  expect(await page.evaluate(() => localStorage.getItem("markdown-os-theme"))).toBe("nord-dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "nord-dark");
});

test("focus mode hides the sidebar and tabs and shows a compact contents list", async ({
  page,
}) => {
  const ui = app(page);
  await page.getByRole("button", { name: "Open options menu" }).click();
  await page.getByRole("menuitem", { name: "Focus mode" }).click();
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeHidden();
  await expect(ui.tabs).toBeHidden();
  await expect(page.locator(".focus-toc")).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Formatting toolbar" })).toBeVisible();

  await page.keyboard.press("Control+Shift+F");
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
});
