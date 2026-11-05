import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // Specs share one dev server and one database, so they run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    locale: "zh-TW",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // CI tests the production build; locally the dev server is faster to start.
    command: process.env.CI
      ? `pnpm build && pnpm start --port ${PORT}`
      : `pnpm dev --port ${PORT}`,
    url: `${baseURL}/api/health`,
    // Never reuse a running server: it would point at the developer's real database.
    reuseExistingServer: false,
    env: {
      PLANNER_DB_PATH: ".data/e2e.db",
      // Process env beats .env.local, so specs never reach the real API.
      DEEPSEEK_API_KEY: "e2e-fake-key",
      DEEPSEEK_BASE_URL: "http://127.0.0.1:3199",
    },
    timeout: 180_000,
  },
});
