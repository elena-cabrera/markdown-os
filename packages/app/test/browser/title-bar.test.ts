import { describe, expect, test } from "vitest";
import type { Platform } from "../../src/platform/types.ts";
import { mountApp } from "./mount-app.ts";

describe("the desktop title bar", () => {
  test("follows the theme the user picks, light or dark", async () => {
    const { app, platform } = await mountApp({ "a.md": "# A\n" });
    const sent: (boolean | null)[] = [];
    const desktop: Platform = platform;
    desktop.windowTheme = (dark) => {
      sent.push(dark);
    };
    app.theme.choose("dracula");
    app.theme.choose("nord-light");
    expect(sent).toEqual([true, false]);
  });
});
