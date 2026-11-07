import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  // The db client resolves "drizzle" from process.cwd(), which makes the tracer
  // sweep the whole project; keep desktop outputs and tooling out of the bundle.
  outputFileTracingExcludes: {
    "*": [
      ".data/**",
      "src/**",
      "desktop/**",
      "coverage/**",
      "test-results/**",
      "playwright-report/**",
      "docs/**",
      "e2e/**",
      "e2e-desktop/**",
      "electron-builder.yml",
      "eval/**",
      ".superpowers/**",
      ".claude/**",
      "pnpm-lock.yaml",
      "tsconfig.tsbuildinfo",
      "*.md",
      "*.config.{ts,mjs,mts}",
      "lefthook.yml",
      "vitest.setup.ts",
    ],
  },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // Uploads are capped at 5 MB; leave room for the action payload's overhead.
      bodySizeLimit: "6mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
