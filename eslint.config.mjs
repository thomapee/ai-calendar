import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";
import tseslint from "typescript-eslint";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Type-aware rules catch the async and typing bugs plain linting misses.
    files: ["**/*.{ts,tsx,mts}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
  },
  {
    // Server actions must be async, but better-sqlite3 is synchronous.
    files: ["src/app/actions/**/*.ts"],
    rules: { "@typescript-eslint/require-await": "off" },
  },
  // Must stay last: turns off stylistic rules that Prettier owns.
  prettier,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "desktop/dist/**",
    "desktop/release/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
    // Git-ignored scratch (spikes, SDD reports).
    ".superpowers/**",
    // Claude Code session worktrees are separate checkouts.
    ".claude/worktrees/**",
  ]),
]);

export default eslintConfig;
