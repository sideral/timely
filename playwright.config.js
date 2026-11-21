import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Keep one database path across Playwright's config reloads in worker processes.
process.env.TIMELY_E2E_DIR ||= mkdtempSync(join(tmpdir(), "timely-e2e-"));
export const E2E_PASSWORD = "e2e-password";

export default defineConfig({
  testDir: "./tests",
  // Tests share one server database.
  workers: 1,
  use: {
    baseURL: "http://localhost:5174",
    headless: true,
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }
      : {},
  },
  webServer: {
    command: "npx vite --host 127.0.0.1 --port 5174 --strictPort",
    url: "http://localhost:5174/healthz",
    reuseExistingServer: false,
    env: {
      TIMELY_PASSWORD: E2E_PASSWORD,
      TIMELY_DB: join(process.env.TIMELY_E2E_DIR, "timely.db"),
    },
  },
});
