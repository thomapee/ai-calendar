// Runs vitest on Electron's own Node, the one the app runs on: MXC's process streams need a
// newer Node than the one installed may be. Arguments go to vitest (`pnpm test -- <file>`).
// The tests' temp folders go in one folder of their own, removed when the run ends.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const electron = require("electron");
const vitest = path.join(
  path.dirname(require.resolve("vitest/package.json")),
  "vitest.mjs",
);
const temp = mkdtempSync(path.join(os.tmpdir(), "ai-calendar-test-"));
const result = spawnSync(electron, [vitest, "run", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    TEMP: temp,
    TMP: temp,
  },
});
rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
process.exit(result.status ?? 1);
