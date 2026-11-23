import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * The module rule: a module folder is used only through its `index.ts`. `src/shared/` is a flat
 * set of files imported directly, except `shared/calendar`, which is a module. Tests and test
 * helpers may reach into internals.
 */
const calendarInternals = {
  regex: "(^|/)shared/calendar/.",
  message: "Import shared/calendar through its index.",
};
const insideOther = (regex) => ({
  patterns: [
    {
      regex,
      message: "Import another module through its index.ts, not its files.",
    },
    calendarInternals,
  ],
});
const moduleRoots = ["src/main", "src/renderer/src"];
const notTests = ["**/*.test.{ts,tsx}", "**/test-*.{ts,tsx}"];

export default defineConfig([
  {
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
    files: ["src/renderer/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
  },
  // A file `depth` folders inside a module may not import `../`×depth + another module's file.
  ...moduleRoots.flatMap((root) =>
    [1, 2, 3].map((depth) => ({
      files: [`${root}/*${"/*".repeat(depth)}.{ts,tsx}`],
      ignores: notTests,
      rules: {
        "no-restricted-imports": [
          "error",
          insideOther(`^([.][.]/){${depth}}[^./][^/]*/[^/]+`),
        ],
      },
    })),
  ),
  {
    // Files beside the modules may not import `./module/file`.
    files: ["src/main/*.ts", "src/renderer/src/*.{ts,tsx}", "src/preload/*.ts"],
    ignores: notTests,
    rules: {
      "no-restricted-imports": ["error", insideOther("^[.]/[^/]+/[^/]+")],
    },
  },
  // Must stay last: turns off stylistic rules that Prettier owns.
  prettier,
  globalIgnores([
    "out/**",
    "dist/**",
    "build/python/**",
    ".superpowers/**",
    ".claude/worktrees/**",
  ]),
]);
