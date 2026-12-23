import { describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { PREF_KEYS } from "../../src/lib/prefs.ts";
import { type Platform, PlatformError } from "../../src/platform/types.ts";
import type { MemoryPlatform } from "../support/memory-platform.ts";
import { editorText, mountApp } from "./mount-app.ts";

const RELEASE = { version: "9.9.9", url: "https://github.com/elena-cabrera/markdown-os/releases" };

/** A desktop platform with a release on offer. `finish` ends the download, `fail` the install. */
function offering(options: { installable?: boolean } = {}) {
  const calls: string[] = [];
  let progress: (percent: number | null) => void = () => {};
  let finish: () => void = () => {};
  let failInstall: () => void = () => {};
  const setUp = (memory: MemoryPlatform) => {
    const platform: Platform = memory;
    platform.checkForUpdate = async () => RELEASE;
    platform.canInstallUpdate = async () => options.installable ?? true;
    platform.downloadUpdate = (report) => {
      calls.push("download");
      progress = report;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    platform.installUpdate = () => {
      calls.push("install");
      return new Promise((_, reject) => {
        failInstall = () => reject(new PlatformError("io", "permission denied"));
      });
    };
    platform.openExternal = (url) => {
      calls.push(`open ${url}`);
    };
  };
  return {
    setUp,
    calls,
    progress: (percent: number | null) => progress(percent),
    finish: () => finish(),
    failInstall: () => failInstall(),
  };
}

const banner = () => page.getByRole("status").filter({ hasText: "Markdown-OS 9.9.9" });
const sentence = (text: string) => banner().getByText(text, { exact: true });

describe("the update notice", () => {
  test("offers to update and restart, and Not now hides it until the next version", async () => {
    const update = offering();
    await mountApp({ "a.md": "A" }, update.setUp);
    await expect.element(sentence("Markdown-OS 9.9.9 is available.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Update and restart" })).toBeVisible();
    // A real click, with no file open: the empty state must not cover the notice.
    await page.getByRole("button", { name: "Not now" }).click();
    await expect.element(banner()).not.toBeInTheDocument();
    expect(localStorage.getItem(PREF_KEYS.dismissedUpdate)).toBe("9.9.9");
  });

  test("looks again every hour while the app is open, without touching an update under way", async () => {
    const timers = vi.spyOn(window, "setInterval");
    const update = offering();
    let latest: typeof RELEASE | null = null;
    let looks = 0;
    await mountApp({ "a.md": "A" }, (memory) => {
      update.setUp(memory);
      (memory as Platform).checkForUpdate = async () => {
        looks++;
        return latest;
      };
    });
    await expect.poll(() => looks).toBe(1);
    const hourly = timers.mock.calls.filter(([, delay]) => delay === 60 * 60 * 1000);
    timers.mockRestore();
    expect(hourly).toHaveLength(1);
    const lookAgain = hourly[0]?.[0] as () => void;
    await expect.element(banner()).not.toBeInTheDocument();

    latest = RELEASE;
    lookAgain();
    await expect.element(sentence("Markdown-OS 9.9.9 is available.")).toBeVisible();
    await page.getByRole("button", { name: "Update and restart" }).click();
    const status = page.getByRole("status").filter({ hasText: "Downloading" });
    await expect.element(status).toBeVisible();
    latest = { ...RELEASE, version: "9.9.10" };
    lookAgain();
    await expect.poll(() => looks).toBe(3);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await expect.element(status).toBeVisible();
    expect(update.calls).toEqual(["download"]);
  });

  test("shows the download's progress, cannot start twice, and covers the page to install", async () => {
    const update = offering();
    await mountApp({ "a.md": "A" }, update.setUp);
    const button = page.getByRole("button", { name: "Update and restart" });
    await expect.element(button).toBeVisible();
    const element = button.element() as HTMLButtonElement;
    element.click();
    element.click();
    expect(update.calls).toEqual(["download"]);

    const status = page.getByRole("status").filter({ hasText: "Downloading" });
    await expect.element(status).toHaveTextContent("Downloading…");
    update.progress(42);
    await expect.element(status).toHaveTextContent("Downloading… 42%");
    // Only "Downloading…" is announced, not each percent.
    expect(status.element().querySelector("[aria-hidden=true]")?.textContent).toBe(" 42%");
    expect(status.element().querySelectorAll("button")).toHaveLength(0);

    update.finish();
    await expect.poll(() => update.calls).toEqual(["download", "install"]);
    await expect.element(page.getByText("Restarting…")).toBeVisible();
    const behind = [...document.body.children].filter((el) => !el.matches(".update-cover"));
    expect(behind.every((el) => (el as HTMLElement).inert)).toBe(true);
    // The next test needs the page back.
    update.failInstall();
    await expect.poll(() => document.querySelector(".update-cover")).toBeNull();
  });

  test("a failed install uncovers the page, says so, and offers the download page", async () => {
    const update = offering();
    await mountApp({ "a.md": "A" }, update.setUp);
    await page.getByRole("treeitem", { name: "a.md" }).click();
    await page.getByRole("button", { name: "Update and restart" }).click();
    update.finish();
    await expect.poll(() => update.calls).toEqual(["download", "install"]);
    update.failInstall();
    await expect.element(sentence("Markdown-OS 9.9.9 could not be installed.")).toBeVisible();
    expect(document.querySelector(".update-cover")).toBeNull();

    await userEvent.type(editorText(), " still works");
    await expect.element(editorText()).toHaveValue("A still works");
    await page.getByRole("button", { name: "Download" }).click();
    expect(update.calls.at(-1)).toBe(`open ${RELEASE.url}`);
    await expect.element(page.getByRole("button", { name: "Not now" })).toBeVisible();
  });

  test("tells a copy that cannot replace itself to move to the Applications folder", async () => {
    const update = offering({ installable: false });
    await mountApp({ "a.md": "A" }, update.setUp);
    await expect
      .element(
        sentence(
          "Markdown-OS 9.9.9 is available. Move Markdown-OS to the Applications folder to update it.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Download" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Update and restart" }))
      .not.toBeInTheDocument();
  });

  for (const theme of ["light", "dark"]) {
    test(`fits a narrow window in the ${theme} theme`, async () => {
      const update = offering({ installable: false });
      await mountApp({ "a.md": "A" }, update.setUp);
      document.documentElement.dataset.theme = theme;
      await page.viewport(960, 640);
      await expect.element(banner()).toBeVisible();
      const box = (banner().element() as HTMLElement).getBoundingClientRect();
      const buttons = (
        page.getByRole("button", { name: "Not now" }).element() as HTMLElement
      ).getBoundingClientRect();
      expect(buttons.right).toBeLessThanOrEqual(box.right);
      expect(getComputedStyle(banner().element()).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    });
  }
});
