// Minimal dev launcher for the staged dsh (desktop/build), used by the dsh contract.
// It follows ADR 0005's launch rules: bin.js, DSH_HOME and cwd by realpathSync.native, and an
// explicit env with nothing inherited beyond an allow-list. Task 7's buildDshLaunch replaces it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DESKTOP = path.resolve(HERE, "..");
export const STAGED_NODE = path.join(DESKTOP, "build", "node", "node.exe");
export const STAGED_DSH_BIN = path.join(
  DESKTOP,
  "build",
  "dsh",
  "node_modules",
  "@deepseek-ai",
  "dsh",
  "lib",
  "bin.js",
);

/** The only names dsh inherits from this process (plan Task 7). */
export const PASS_THROUGH_ENV = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "windir",
  "ComSpec",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
];

const native = (p) => {
  fs.mkdirSync(p, { recursive: true });
  return fs.realpathSync.native(p);
};

/**
 * Starts `dsh --profile web` and resolves when it prints its URL.
 * @param {{ overlay: string, home: string, agentsHome: string, cwd: string, port: number,
 *   llmBase: string, proxyToken: string, planner: Record<string, string>, logFile: string,
 *   bootTimeoutMs?: number, onSpawn?: (pid: number) => void }} opts
 *   `planner` holds the PLANNER_* names the overlay reads; `onSpawn` gets the PID at once,
 *   so the caller can kill it even when boot fails.
 * @returns {Promise<{ pid: number, child: import("node:child_process").ChildProcess,
 *   url: string, bootMs: number, log(): string }>}
 */
export async function launchDsh(opts) {
  const env = {};
  for (const name of PASS_THROUGH_ENV) {
    const key = Object.keys(process.env).find(
      (k) => k.toUpperCase() === name.toUpperCase(),
    );
    if (key !== undefined) env[name] = process.env[key];
  }
  Object.assign(env, opts.planner, {
    DSH_HOME: native(opts.home),
    DSH_AGENTS_HOME: native(opts.agentsHome),
    DSH_TELEMETRY_DISABLED: "1",
    DEEPSEEK_BASE_URL: `${opts.llmBase}/anthropic`,
    DEEPSEEK_API_KEY: opts.proxyToken,
  });
  const bin = fs.realpathSync.native(STAGED_DSH_BIN);
  const overlay = fs.realpathSync.native(opts.overlay);
  const out = fs.openSync(opts.logFile, "w");
  const t0 = Date.now();
  const child = spawn(
    fs.realpathSync.native(STAGED_NODE),
    [
      bin,
      "--profile",
      "web",
      "--patch",
      overlay,
      "--no-open",
      "--port",
      String(opts.port),
    ],
    {
      cwd: native(opts.cwd),
      env,
      stdio: ["ignore", out, out],
      windowsHide: true,
    },
  );
  fs.closeSync(out);
  let spawnError;
  // A failed spawn emits "error" and has no PID: reject instead of crashing the caller.
  child.on("error", (error) => (spawnError = error));
  if (child.pid !== undefined) opts.onSpawn?.(child.pid);
  const log = () => fs.readFileSync(opts.logFile, "utf8");
  const deadline = t0 + (opts.bootTimeoutMs ?? 180_000);
  while (Date.now() < deadline) {
    const m = /dsh web: (http\S+)/.exec(log());
    if (m)
      return { pid: child.pid, child, url: m[1], bootMs: Date.now() - t0, log };
    if (spawnError) throw new Error(`dsh did not start: ${spawnError.message}`);
    if (child.exitCode !== null)
      throw new Error(`dsh exited (${child.exitCode}):\n${log()}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`dsh did not print its URL:\n${log()}`);
}
