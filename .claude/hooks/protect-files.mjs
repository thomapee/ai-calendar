// PreToolUse hook: refuse edits to secrets, the lockfile, generated files and git internals.
// Exit code 2 blocks the tool call and sends stderr back to Claude as the reason.
import { readFileSync } from "node:fs";
import path from "node:path";

const PROTECTED_NAMES = new Set(["pnpm-lock.yaml", "next-env.d.ts"]);
const PROTECTED_DIRS = new Set([".git", "node_modules", ".next"]);

function isProtected(filePath) {
  const parts = path.normalize(filePath).split(/[\\/]/);
  const name = parts.at(-1) ?? "";
  if (PROTECTED_NAMES.has(name)) return true;
  if (name.startsWith(".env") && name !== ".env.example") return true;
  return parts.some((part) => PROTECTED_DIRS.has(part));
}

const event = JSON.parse(readFileSync(0, "utf8"));
const filePath = event.tool_input?.file_path ?? "";
if (filePath && isProtected(filePath)) {
  process.stderr.write(
    `${filePath} is protected. Secrets (.env*), pnpm-lock.yaml (use \`pnpm add\`), ` +
      "generated files and .git/node_modules/.next must not be edited directly.\n",
  );
  process.exit(2);
}
