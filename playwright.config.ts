import { defineConfig, devices } from "@playwright/test";

/** Another port lets two checkouts run the suite at the same time. */
const WEB_PORT = Number(process.env.E2E_PORT ?? 4400);

/**
 * End-to-end tests. "web/*": the web build (IndexedDB) in Chromium and WebKit.
 * "cli": the real `markdown-os` binary serving a temporary folder, checked byte for byte on disk.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  projects: [
    {
      name: "web/chromium",
      testDir: "e2e/web",
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${WEB_PORT}/app/` },
    },
    {
      name: "web/webkit",
      testDir: "e2e/web",
      use: { ...devices["Desktop Safari"], baseURL: `http://localhost:${WEB_PORT}/app/` },
    },
    { name: "cli-build", testDir: "e2e/cli", testMatch: "build.setup.ts" },
    {
      name: "cli",
      testDir: "e2e/cli",
      dependencies: ["cli-build"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `pnpm --filter @markdown-os/app build:web && pnpm --filter @markdown-os/app exec vite preview --mode web --strictPort --port ${WEB_PORT}`,
    url: `http://localhost:${WEB_PORT}/app/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
