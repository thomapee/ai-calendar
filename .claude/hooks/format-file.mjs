// PostToolUse hook: format and lint-fix the file Claude just edited, and flag that
// the Stop gate has work to check unless it is Markdown. Never blocks: the Stop hook
// is the real gate.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const event = JSON.parse(readFileSync(0, "utf8"));
const filePath = event.tool_input?.file_path ?? "";
const ext = path.extname(filePath);

const PRETTIER_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".json",
  ".css",
  ".md",
  ".yml",
  ".yaml",
]);
const ESLINT_EXTS = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".mts"]);

function run(bin, args) {
  spawnSync(
    process.execPath,
    [path.join(projectDir, "node_modules", ...bin), ...args],
    {
      cwd: projectDir,
      stdio: "ignore",
    },
  );
}

if (filePath && !path.relative(projectDir, filePath).startsWith("..")) {
  if (ESLINT_EXTS.has(ext))
    run(["eslint", "bin", "eslint.js"], ["--fix", filePath]);
  if (PRETTIER_EXTS.has(ext))
    run(
      ["prettier", "bin", "prettier.cjs"],
      ["--write", "--ignore-unknown", filePath],
    );
  if (ext !== ".md")
    writeFileSync(path.join(projectDir, ".claude", ".checks-pending"), "");
}
