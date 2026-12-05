import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "main",
          environment: "node",
          // Loading Pi inside a test takes seconds on a cold or busy machine; 5 s timed out.
          testTimeout: 30_000,
          hookTimeout: 30_000,
          globals: true,
          include: ["src/main/**/*.test.ts", "src/shared/**/*.test.ts"],
        },
      },
      {
        plugins: [react()],
        test: {
          name: "renderer",
          environment: "jsdom",
          globals: true,
          include: ["src/renderer/**/*.test.{ts,tsx}"],
          setupFiles: ["./src/renderer/src/test-dom.ts"],
        },
      },
    ],
  },
});
