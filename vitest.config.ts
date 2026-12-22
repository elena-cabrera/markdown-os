import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["packages/*/test/unit/**/*.test.ts", "packages/*/test/unit/**/*.test.tsx"],
        },
      },
      {
        define: { __PLATFORM__: JSON.stringify("web") },
        test: {
          name: "browser",
          include: ["packages/*/test/browser/**/*.test.ts", "packages/*/test/browser/**/*.test.tsx"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }, { browser: "webkit" }],
          },
        },
      },
    ],
  },
});
