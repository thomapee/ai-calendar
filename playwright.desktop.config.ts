import { defineConfig } from "@playwright/test";

// Smoke test for the packaged desktop app. Run `pnpm desktop:package` first: the specs launch
// desktop/release/win-unpacked, not a dev server.
export default defineConfig({
  testDir: "./e2e-desktop",
  // One app at a time: the specs launch and close real Electron processes.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  timeout: 120_000,
  expect: { timeout: 30_000 },
});
