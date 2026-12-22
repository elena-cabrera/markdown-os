import { fileURLToPath } from "node:url";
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
        define: { __PLATFORM__: JSON.stringify("web"), __APP_VERSION__: JSON.stringify("test") },
        resolve: {
          alias: {
            "#platform": fileURLToPath(
              new URL("./packages/app/src/platform/web.ts", import.meta.url),
            ),
          },
        },
        test: {
          name: "browser",
          include: [
            "packages/*/test/browser/**/*.test.ts",
            "packages/*/test/browser/**/*.test.tsx",
          ],
          // The performance tests measure milliseconds: other files running beside them add noise.
          fileParallelism: false,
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
