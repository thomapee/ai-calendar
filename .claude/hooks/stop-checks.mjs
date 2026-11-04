// Stop hook: run the quality gate before Claude may finish, but only when Claude edited
// files this turn (format-file.mjs leaves a .checks-pending marker).
// On failure, exit 2 with the output on stderr so Claude sees it and keeps working.
// `stop_hook_active` means Claude is already continuing because of this hook; let it
// stop then, to avoid an endless loop, and leave the failure for the human.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const marker = path.join(projectDir, ".claude", ".checks-pending");
const event = JSON.parse(readFileSync(0, "utf8"));

if (event.stop_hook_active || !existsSync(marker)) process.exit(0);

const CHECKS = ["lint", "format:check", "typecheck", "test"];
const failures = [];
for (const script of CHECKS) {
  // A single command string: pnpm is a .cmd shim on Windows, so it needs a shell.
  const result = spawnSync(`pnpm --silent ${script}`, {
    cwd: projectDir,
    encoding: "utf8",
    shell: true,
  });
  if (result.status !== 0) {
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`
      .trim()
      .slice(-2000);
    failures.push(`## pnpm ${script} failed\n${output}`);
  }
}

if (failures.length > 0) {
  process.stderr.write(
    `Checks failed; fix these before finishing:\n\n${failures.join("\n\n")}\n`,
  );
  process.exit(2);
}
rmSync(marker, { force: true });
