import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";

const system32 = () =>
  path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");

/** `taskkill /PID <pid> /T /F`: the agent with the shells and tools it started. */
export function killTree(pid: number): void {
  spawnSync(
    path.join(system32(), "taskkill.exe"),
    ["/PID", String(pid), "/T", "/F"],
    { windowsHide: true },
  );
}

/** The executable path of a running process, or null when there is none (or it cannot be read). */
export function processImagePath(pid: number): string | null {
  const ps = spawnSync(
    path.join(system32(), "WindowsPowerShell", "v1.0", "powershell.exe"),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Process -Id ${Math.trunc(pid)} -ErrorAction SilentlyContinue).Path`,
    ],
    { windowsHide: true, encoding: "utf8", timeout: 15_000 },
  );
  const out = ps.status === 0 ? ps.stdout.trim() : "";
  return out === "" ? null : out;
}

export type KillStaleOptions = {
  /** Defaults to `killTree`. */
  kill?: (pid: number) => void;
  /** Defaults to `fs.realpathSync.native`, as `buildGeminiLaunch` resolves the node it spawns. */
  realpath?: (p: string) => string;
};

/** A path's native real path, lower case (Windows compares paths that way). */
function realKey(p: string, realpath: (p: string) => string): string {
  let real: string;
  try {
    real = realpath(p);
  } catch {
    real = path.resolve(p);
  }
  return real.toLowerCase();
}

/**
 * After a crash the last agent may still run: kills the PID in `pidFile`, but only when that
 * process is still our `nodeExe` (a reused PID belongs to someone else), compared by real path.
 * The file is deleted either way. True when something was killed.
 */
export function killStale(
  pidFile: string,
  nodeExe: string,
  imagePath: (pid: number) => string | null,
  { kill = killTree, realpath = realpathSync.native }: KillStaleOptions = {},
): boolean {
  let text: string;
  try {
    text = readFileSync(pidFile, "utf8").trim();
  } catch {
    return false;
  }
  rmSync(pidFile, { force: true });
  if (!/^\d+$/.test(text)) return false;
  const pid = Number(text);
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  const image = imagePath(pid);
  if (image === null) return false;
  if (realKey(image, realpath) !== realKey(nodeExe, realpath)) return false;
  kill(pid);
  return true;
}
