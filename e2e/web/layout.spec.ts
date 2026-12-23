import { expect, test } from "@playwright/test";
import { app } from "../support/app.ts";
import { seedBrowserStorage } from "../support/web.ts";

const PHONE = { width: 412, height: 823 };
const DESKTOP = { width: 1280, height: 720 };

for (const [name, size] of [
  ["phone", PHONE],
  ["desktop", DESKTOP],
] as const) {
  test(`the first document appears without moving the page (${name})`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "the Layout Instability API is Chromium's");
    await page.setViewportSize(size);
    await page.addInitScript(() => {
      // Slow storage: the app paints its frame well before the first document is read.
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...args) {
        const request = open.apply(this, args);
        Object.defineProperty(request, "onsuccess", {
          set(handler: (event: Event) => void) {
            request.addEventListener("success", (event) => {
              setTimeout(() => handler.call(request, event), 500);
            });
          },
        });
        return request;
      };
      const shifts: number[] = [];
      Object.assign(window, { shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number })[])
          shifts.push(entry.value);
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto("./");
    await expect(app(page).editor).toContainText("Welcome to Markdown-OS Web");
    await expect(app(page).tabs).toHaveText(["Welcome.md"]);
    // Two frames, so that the last layout has been reported.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const shifts = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts);
    expect(shifts.reduce((sum, value) => sum + value, 0)).toBeLessThan(0.02);
  });

  test(`the last block scrolls clear of the floating toolbar (${name})`, async ({ page }) => {
    const paragraphs = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}.`).join("\n\n");
    await seedBrowserStorage(page, { "long.md": `# Long\n\n${paragraphs}\n\nThe last line.\n` });
    await page.setViewportSize(size);
    await page.goto("./?file=long.md");
    const last = app(page).block("p", "The last line.");
    await expect(last).toBeAttached();
    const scroller = page.locator(".editor-scroll");
    // Off-screen blocks get their real height once near the viewport: scroll until it settles.
    await expect
      .poll(() =>
        scroller.evaluate((element) => {
          const before = element.scrollTop;
          element.scrollTop = element.scrollHeight;
          return element.scrollTop === before;
        }),
      )
      .toBe(true);
    const lastBox = await last.boundingBox();
    const toolbarBox = await page.getByRole("toolbar").boundingBox();
    expect(lastBox && toolbarBox).toBeTruthy();
    if (!lastBox || !toolbarBox) return;
    expect(lastBox.y + lastBox.height + 16).toBeLessThanOrEqual(toolbarBox.y);
  });
}
