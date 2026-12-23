import { defineConfig, devices } from "@playwright/test";

const live = process.env.LIVE_URL;
export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: live ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { baseURL: live ?? "http://localhost:5173", trace: "retain-on-failure", serviceWorkers: "block" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /live/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /(demo|look)\.spec/ },
    { name: "safari", use: { ...devices["Desktop Safari"] }, testMatch: /(demo|look)\.spec/ },
    { name: "live", use: { ...devices["Desktop Chrome"] }, testMatch: /live\.spec/ },
  ],
  ...(!live && {
    webServer: [
      { command: "pnpm --filter worker dev", url: "http://localhost:8787/api/health", reuseExistingServer: true, timeout: 90_000 },
      { command: "pnpm --filter web dev", url: "http://localhost:5173", reuseExistingServer: true },
    ],
  }),
});
