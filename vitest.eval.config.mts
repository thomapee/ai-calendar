import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Opt-in live checks (`pnpm eval`); never part of `pnpm test` or `pnpm check`.
// Mirrors vitest.config.mts' `@` alias and React plugin.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.eval.ts"],
    testTimeout: 900_000,
    reporters: ["verbose"],
  },
});
