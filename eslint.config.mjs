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
  {
    // Runs in the server utility process, which only loads CommonJS.
    files: ["desktop/server-entry.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Must stay last: turns off stylistic rules that Prettier owns.
  prettier,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "desktop/dist/**",
    "desktop/build/**",
    "desktop/release/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
    // Git-ignored scratch (spikes, SDD reports).
    ".superpowers/**",
    // Claude Code session worktrees are separate checkouts.
    ".claude/worktrees/**",
    // Frozen G0 agent set, copied verbatim (see eval/agent/README.md).
    "eval/agent/**",
    // Vendored OpenCC build, copied unchanged (see the plugin's README).
    "desktop/resources/dsh/plugins/planner-gate/vendor/**",
  ]),
]);

export default eslintConfig;
