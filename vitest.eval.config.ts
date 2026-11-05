import { defineConfig } from "vitest/config";

// Opt-in live checks (`pnpm eval`); never part of `pnpm test` or `pnpm check`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.eval.ts"],
    testTimeout: 900_000,
  },
});
