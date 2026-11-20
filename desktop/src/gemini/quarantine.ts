import fs from "node:fs";
import path from "node:path";

/** A workspace `.gemini` could not be moved away; the agent must not start on it. */
export class QuarantineError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "QuarantineError";
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `yyyyMMdd-HHmmss` in local time. */
function stamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * Moves the 工作區's `.gemini` (any case; a folder, file, junction or symlink, moved as itself,
 * never followed) to `<quarantine>\<yyyyMMdd-HHmmss>-<n>\<name>`. Its settings, policies, hooks
 * and commands could otherwise run code or loosen the rules. `GEMINI.md` stays: it is text the
 * agent reads, and agent writes to it are refused.
 * @throws QuarantineError when a move fails; the entry is then left where it was.
 */
export function quarantineWorkspaceConfig(
  workspace: string,
  quarantineDir: string,
  now: Date,
): { moved: string[] } {
  const moved: string[] = [];
  for (const name of fs.readdirSync(workspace)) {
    if (name.toLowerCase() !== ".gemini") continue;
    const source = path.join(workspace, name);
    try {
      let n = 1;
      let dir = path.join(quarantineDir, `${stamp(now)}-${n}`);
      while (fs.existsSync(dir))
        dir = path.join(quarantineDir, `${stamp(now)}-${++n}`);
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, name);
      // rename moves a junction or symlink itself, not what it points at.
      fs.renameSync(source, dest);
      moved.push(dest);
    } catch (error) {
      throw new QuarantineError(
        `could not quarantine ${source}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`,
        { cause: error },
      );
    }
  }
  return { moved };
}
