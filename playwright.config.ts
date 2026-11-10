import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

// Every run starts from an empty database, never the developer's real one. This runs before the
// server starts: /api/health opens the database, which on Windows locks it against deletion.
const resetDb = `node -e "for (const s of ['', '-wal', '-shm', '-journal']) require('fs').rmSync('.data/e2e.db' + s, { force: true })"`;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // Specs share one dev server and one database, so they run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // The database is reset only at server start, so a retry would meet the first attempt's rows.
  retries: 0,
  // The HTML report is what CI uploads when a spec fails.
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    locale: "zh-TW",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // CI tests the production build; locally the dev server is faster to start.
    command: process.env.CI
      ? `${resetDb} && pnpm build && pnpm start --port ${PORT}`
      : `${resetDb} && pnpm dev --port ${PORT}`,
    url: `${baseURL}/api/health`,
    // Never reuse a running server: it would point at the developer's real database.
    reuseExistingServer: false,
    env: {
      PLANNER_DB_PATH: ".data/e2e.db",
      // Process env beats .env.local, so specs never reach the real API.
      DEEPSEEK_API_KEY: "e2e-fake-key",
      DEEPSEEK_BASE_URL: "http://127.0.0.1:3199",
      PLANNER_MCP_TOKEN: "e2e-mcp-token",
    },
    timeout: 180_000,
  },
});
