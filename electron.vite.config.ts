import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  // zod is bundled into the main process, so the installer carries no copy of it.
  main: { build: { externalizeDeps: { exclude: ["zod"] } } },
  preload: {},
  renderer: {
    plugins: [react(), tailwindcss()],
    build: { minify: true },
  },
});
