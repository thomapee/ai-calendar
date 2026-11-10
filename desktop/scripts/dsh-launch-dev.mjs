// Dev launcher for the staged dsh (desktop/build), used by the dsh contract. The spawn itself
// (args, env allow-list, native real paths) is the app's own `buildDshLaunch` from the compiled
// desktop/dist/dsh/launch.js (ruling R6), so the contract proves what the app runs.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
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
export const LAUNCH_JS = path.join(DESKTOP, "dist", "dsh", "launch.js");

const native = (p) => {
  fs.mkdirSync(p, { recursive: true });
  return fs.realpathSync.native(p);
};

/**
 * Starts `dsh --profile web` and resolves when it prints its URL.
 * @param {{ overlay: string, home: string, agentsHome: string, cwd: string, port: number,
 *   llmBase: string, proxyToken: string, mcpUrl: string, mcpToken: string, hostUrl: string,
 *   hostToken: string, workspace: string, protectedDirs: string[], gateInstance: string,
 *   logFile: string,
 *   bootTimeoutMs?: number, onSpawn?: (pid: number) => void }} opts
 *   `onSpawn` gets the PID at once, so the caller can kill it even when boot fails.
 * @returns {Promise<{ pid: number, child: import("node:child_process").ChildProcess,
 *   url: string, bootMs: number, log(): string }>}
 */
export async function launchDsh(opts) {
  const { buildDshLaunch, parseDshUrl } = createRequire(import.meta.url)(
    LAUNCH_JS,
  );
  for (const dir of [opts.home, opts.agentsHome, opts.cwd]) native(dir);
  const launch = buildDshLaunch({
    nodeExe: STAGED_NODE,
    binJs: STAGED_DSH_BIN,
    overlay: opts.overlay,
    home: opts.home,
    agentsHome: opts.agentsHome,
    cwd: opts.cwd,
    port: opts.port,
    llmBase: opts.llmBase,
    proxyToken: opts.proxyToken,
    mcpUrl: opts.mcpUrl,
    mcpToken: opts.mcpToken,
    hostUrl: opts.hostUrl,
    hostToken: opts.hostToken,
    workspace: opts.workspace,
    protectedDirs: opts.protectedDirs,
    gateInstance: opts.gateInstance,
    baseEnv: process.env,
  });
  const out = fs.openSync(opts.logFile, "w");
  const t0 = Date.now();
  const child = spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env: launch.env,
    stdio: ["ignore", out, out],
    windowsHide: true,
  });
  fs.closeSync(out);
  let spawnError;
  // A failed spawn emits "error" and has no PID: reject instead of crashing the caller.
  child.on("error", (error) => (spawnError = error));
  if (child.pid !== undefined) opts.onSpawn?.(child.pid);
  const log = () => fs.readFileSync(opts.logFile, "utf8");
  const deadline = t0 + (opts.bootTimeoutMs ?? 180_000);
  while (Date.now() < deadline) {
    const url = log()
      .split(/\r?\n/)
      .map(parseDshUrl)
      .find((u) => u !== null && new URL(u).port === String(opts.port));
    if (url)
      return { pid: child.pid, child, url, bootMs: Date.now() - t0, log };
    if (spawnError) throw new Error(`dsh did not start: ${spawnError.message}`);
    if (child.exitCode !== null)
      throw new Error(`dsh exited (${child.exitCode}):\n${log()}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`dsh did not print its URL:\n${log()}`);
}
