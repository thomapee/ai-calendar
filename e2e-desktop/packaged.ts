import {
  _electron as electron,
  expect,
  type ElectronApplication,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

// Shared by the packaged-app specs: the fuse-flipped test copy, launching it with the test
// hooks, the secret scan and the app's process tree.

/** `PLANNER_UNPACKED` points the specs at another build, e.g. when the default folder is in use. */
export const unpacked = path.resolve(
  process.env.PLANNER_UNPACKED ?? "desktop/release/win-unpacked",
);
export const shippedExe = path.join(unpacked, "ai-calendar.exe");

// Electron fuse wire (see @electron/fuses): a sentinel, a version byte, a length byte, then one
// byte per fuse, "0" off and "1" on.
const SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");
export const FUSE = {
  runAsNode: 0,
  enableNodeOptionsEnvironmentVariable: 2,
  enableNodeCliInspectArguments: 3,
  onlyLoadAppFromAsar: 5,
} as const;
export const ON = 0x31;
export const OFF = 0x30;

export function fuseOffset(exe: Buffer): number {
  const at = exe.indexOf(SENTINEL);
  if (at === -1) throw new Error("No Electron fuse wire in the executable.");
  return at + SENTINEL.length + 2;
}

/** `globalThis.__plannerTest` in the main process (desktop/src/main.ts, test hooks only). */
export type TestHooks = {
  port: number;
  serverPid: number;
  token: string;
  mcpToken: string;
  proxyToken: string;
};

/**
 * Playwright drives the app through the main-process inspector, which the shipped exe's fuses
 * switch off. The specs run a copy under `<tmp>/<prefix>…/<appDir>` that differs only in that
 * one fuse.
 */
export function prepareTestCopy(
  prefix: string,
  appDir: string,
): { root: string; testExe: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  const dir = path.join(root, appDir);
  const testExe = path.join(dir, "ai-calendar.exe");
  cpSync(unpacked, dir, { recursive: true });
  const exe = readFileSync(testExe);
  exe[fuseOffset(exe) + FUSE.enableNodeCliInspectArguments] = ON;
  writeFileSync(testExe, exe);
  return { root, testExe };
}

/** The current environment plus `extra`, as Playwright's launch wants it. */
export function launchEnv(
  extra: Record<string, string>,
): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) base[k] = v;
  }
  return { ...base, PLANNER_TEST: "1", ...extra };
}

/** Launches the test copy; its stdout and stderr are appended to `output` once it is up. */
export async function launchApp(
  testExe: string,
  env: Record<string, string>,
  output: string[],
): Promise<ElectronApplication> {
  const app = await electron.launch({
    executablePath: testExe,
    env,
    timeout: 60_000,
  });
  // Capture starts only once launch() resolves: lines logged before that are not scanned.
  const proc = app.process();
  proc.stdout?.on("data", (d: Buffer) => output.push(d.toString("utf8")));
  proc.stderr?.on("data", (d: Buffer) => output.push(d.toString("utf8")));
  return app;
}

export async function hooks(app: ElectronApplication): Promise<TestHooks> {
  let found: TestHooks | null = null;
  await expect
    .poll(
      async () => {
        found = await app.evaluate(
          () =>
            (globalThis as { __plannerTest?: TestHooks }).__plannerTest ?? null,
        );
        return found;
      },
      { timeout: 60_000 },
    )
    .toBeTruthy();
  return found!;
}

export function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name));
}

/**
 * Every file under `dir` (UTF-8 and UTF-16LE) and the captured output that holds one of the
 * secrets, as "<where> (<secret name>)" lines. Run it after the app has closed: Chromium keeps
 * some userData files locked while it runs.
 */
export function findSecrets(
  dir: string,
  secrets: Record<string, string>,
  output: string,
): string[] {
  const hits: string[] = [];
  const named = Object.entries(secrets);
  for (const file of filesUnder(dir)) {
    const bytes = readFileSync(file);
    for (const [name, secret] of named) {
      for (const encoding of ["utf8", "utf16le"] as const) {
        if (bytes.includes(Buffer.from(secret, encoding)))
          hits.push(`${file} (${name}, ${encoding})`);
      }
    }
  }
  for (const [name, secret] of named) {
    if (output.includes(secret)) hits.push(`stdout/stderr (${name})`);
  }
  return hits;
}

export type ProcessInfo = {
  pid: number;
  parentPid: number;
  name: string;
  /** Creation time (FILETIME, UTC): with the PID it names one process, never a reused PID. */
  created: string;
  workingSet: number;
};

/** Every process on the machine, from `Get-CimInstance Win32_Process` (no tasklist or wmic). */
export function processes(): ProcessInfo[] {
  const out = execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2}|{3}|{4}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $(if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 }), $_.WorkingSetSize }",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, parentPid, name, created, workingSet] = line.split("|");
      return {
        pid: Number(pid),
        parentPid: Number(parentPid),
        name: name ?? "",
        created: created ?? "0",
        workingSet: Number(workingSet),
      };
    });
}

/**
 * The process `rootPid` and all its descendants. A child counts only if it started after its
 * parent, so a reused parent PID does not pull in strangers.
 */
export function processTree(
  rootPid: number,
  all: ProcessInfo[] = processes(),
): ProcessInfo[] {
  const root = all.find((p) => p.pid === rootPid);
  if (!root) return [];
  const tree = [root];
  for (let i = 0; i < tree.length; i++) {
    const parent = tree[i]!;
    for (const p of all) {
      if (
        p.parentPid === parent.pid &&
        BigInt(p.created) >= BigInt(parent.created) &&
        !tree.includes(p)
      )
        tree.push(p);
    }
  }
  return tree;
}

/** The processes of `tree` still running (same PID and creation time). */
export function survivors(tree: ProcessInfo[]): ProcessInfo[] {
  const now = processes();
  return tree.filter((p) =>
    now.some((q) => q.pid === p.pid && q.created === p.created),
  );
}

/** Kills the process trees of PIDs this run started (`taskkill /PID <pid> /T /F`). */
export function killStarted(pids: number[]): void {
  for (const pid of pids) {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {
      // Already gone.
    }
  }
}
