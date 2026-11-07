import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  // The db client resolves "drizzle" from process.cwd(), which makes the tracer
  // sweep the whole project; keep desktop outputs and tooling out of the bundle.
  outputFileTracingExcludes: {
    "*": [
      "desktop/build/**",
      "desktop/dist/**",
      "desktop/release/**",
      "coverage/**",
      "docs/**",
      "e2e/**",
      "eval/**",
      ".superpowers/**",
      ".claude/**",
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
