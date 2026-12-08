import type { PowerShellOperations } from "@earendil-works/pi-coding-agent";
import type * as MxcModule from "@microsoft/mxc-sdk/v1";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { insideAny } from "./guard";

export type Mxc = Pick<typeof MxcModule, "spawn" | "getPlatformSupport">;

let loaded: Promise<Mxc | null> | null = null;

/** Begins the log line saying the AI's PowerShell runs uncontained; package:check looks for it. */
export const MXC_OFF = "MXC off:";

/**
 * Microsoft's MXC when this Windows runs its process containers (AppContainer), else null: the
 * AI's PowerShell then runs as the student, so why is logged.
 */
export function loadMxc(): Promise<Mxc | null> {
  loaded ??= import("@microsoft/mxc-sdk/v1").then(
    (mxc) => {
      if (supportsContainers(mxc)) return mxc;
      console.error(MXC_OFF, "this Windows runs no process containers");
      return null;
    },
    (err: unknown) => {
      console.error(MXC_OFF, "could not load @microsoft/mxc-sdk:", err);
      return null;
    },
  );
  return loaded;
}

/** Whether `mxc` can run process containers here. */
export function supportsContainers(mxc: Mxc): boolean {
  try {
    const support = mxc.getPlatformSupport();
    return (
      support.isSupported &&
      support.availableMethods.includes("processcontainer")
    );
  } catch {
    return false;
  }
}

export type SandboxPolicy = {
  /** The 工作資料夾: the shell reads and writes there, and outside it only in `temp`. */
  root: string;
  /** Folders it may also read: the bundled Python, pasted attachments. Missing ones are left out. */
  readonly: readonly string[];
  /** Folders it never sees, should the 工作資料夾 hold them: the app's own. */
  denied: readonly string[];
  /** Its own scratch folder: TEMP, Python's and matplotlib's caches; emptied once a run. */
  temp: string;
};

/** Scratch folders being or already emptied in this run of the app. */
const emptied = new Map<string, Promise<void>>();

/**
 * Empties `temp` before the first command of this run of the app. Commands share it (`sandboxEnv`),
 * so what one leaves the next finds; nothing else removes what they leave, and it would grow
 * with every run. Every command waits for it, so none writes there while it is being emptied.
 */
export function emptyOnce(temp: string): Promise<void> {
  let done = emptied.get(temp);
  if (!done) {
    done = rm(temp, { recursive: true, force: true }).catch((err: unknown) => {
      // A file some program still holds stays; the commands run all the same.
      console.error("Could not empty the shell's scratch folder:", err);
    });
    emptied.set(temp, done);
  }
  return done;
}

/** The shell and its arguments before the command (Pi's `getPowerShellConfig`). */
export type ShellConfig = { shell: string; args: string[] };

/** One argument quoted for CreateProcess the way libuv, and so Node's `spawn`, quotes it. */
export function quoteArg(arg: string): string {
  if (arg === "") return '""';
  if (!/[ \t"]/.test(arg)) return arg;
  if (!/["\\]/.test(arg)) return `"${arg}"`;
  let out = "";
  let slashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      slashes++;
      continue;
    }
    out += "\\".repeat(ch === '"' ? slashes * 2 + 1 : slashes) + ch;
    slashes = 0;
  }
  return `"${out}${"\\".repeat(slashes * 2)}"`;
}

// What Pi's own PowerShell operations put around a command (createLocalPowerShellOperations):
// UTF-8 output, and for Windows PowerShell 5.1 an exit code that ignores native stderr records.
export const UTF8_OUTPUT_PREFIX =
  "try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}\n";
export const WINDOWS_POWERSHELL_EXIT_SUFFIX =
  '\n;\nif ($?) { exit 0 }\nif (($LASTEXITCODE -eq 0) -and ("$($Error[0].FullyQualifiedErrorId)" -like "NativeCommandError*")) { exit 0 }\nexit 1';

/** The command line that runs `command` in `config`'s shell, as Pi would run it on the host. */
export function commandLine(config: ShellConfig, command: string): string {
  const suffix =
    path.win32.basename(config.shell).toLowerCase() === "powershell.exe" &&
    !command.endsWith("`")
      ? WINDOWS_POWERSHELL_EXIT_SUFFIX
      : "";
  return [
    config.shell,
    ...config.args,
    `${UTF8_OUTPUT_PREFIX}${command}${suffix}`,
  ]
    .map(quoteArg)
    .join(" ");
}

/** Host variables the container keeps: what finds programs, sets up the bundled Python, and the 工作資料夾 for 垃圾桶. */
const KEPT =
  /^(?:path|pathext|pythonnousersite|pythonutf8|matplotlibrc|ai_calendar_root)$/i;

/**
 * The container's variables over its own defaults (which point the profile folders inside it):
 * the kept ones from `env`, caches in `temp`, and for the prelude which folders it may write
 * (`AI_CALENDAR_ROOTS`) and the scratch folder (`AI_CALENDAR_TEMP`). Windows gives every
 * container a TEMP of its own whatever we pass, and MXC makes a new container for every command,
 * so the prelude points TEMP at `temp`: what one command leaves there, the next one finds.
 */
export function sandboxEnv(
  env: NodeJS.ProcessEnv,
  temp: string,
  roots: readonly string[],
): Record<string, string> {
  const kept = Object.entries(env).filter(
    (entry): entry is [string, string] =>
      KEPT.test(entry[0]) && entry[1] !== undefined,
  );
  return {
    ...Object.fromEntries(kept),
    PYTHONPYCACHEPREFIX: path.join(temp, "pycache"),
    MPLCONFIGDIR: path.join(temp, "matplotlib"),
    AI_CALENDAR_ROOTS: roots.join(";"),
    AI_CALENDAR_TEMP: temp,
  };
}

/** Resolves when `stream` ends or errors, or after `ms` (a grandchild may hold the pipe). */
function ended(stream: Readable | null, ms: number): Promise<void> {
  if (!stream || stream.readableEnded) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    stream.once("end", done);
    stream.once("error", done);
    stream.once("close", done);
  });
}

/**
 * Pi's PowerShell operations, run in an MXC process container: the shell reads and writes only
 * `policy.root` and `policy.temp`, reads `policy.readonly`, sees nothing else of the student's
 * (their profile, other folders, the app's own) and changes no system settings; the network is
 * open. MXC ends a command at its timeout, 停止 kills it, and errors read as Pi's own.
 */
export function sandboxedOperations(
  mxc: Mxc,
  shell: () => ShellConfig,
  policy: SandboxPolicy,
): PowerShellOperations {
  return {
    exec: async (command, cwd, { onData, signal, timeout, env }) => {
      if (signal?.aborted) throw new Error("aborted");
      await emptyOnce(policy.temp);
      for (const dir of ["pycache", "matplotlib"])
        await mkdir(path.join(policy.temp, dir), { recursive: true });
      const roots = [policy.root, policy.temp];
      const config = shell();
      const windows = process.env.SystemRoot ?? "C:\\Windows";
      const readonly = [
        ...policy.readonly,
        // PowerShell 7 lives in Program Files; Windows PowerShell is readable as it is.
        ...(insideAny(config.shell, [windows])
          ? []
          : [path.dirname(config.shell)]),
      ].filter((dir) => existsSync(dir) && !insideAny(dir, roots));
      const proc = await mxc.spawn({
        command: commandLine(config, command),
        workingDirectory: insideAny(cwd, roots) ? cwd : policy.root,
        filesystem: {
          readwritePaths: roots,
          readonlyPaths: readonly,
          deniedPaths: policy.denied.filter((dir) => insideAny(dir, roots)),
        },
        network: { egress: { default: "allow" } },
        // PowerShell does not start in a container without its window station.
        ui: { disable: false },
        inheritDefaultEnvironment: true,
        environment: sandboxEnv(env ?? process.env, policy.temp, roots),
        ...(timeout !== undefined && { timeoutMs: timeout * 1000 }),
      });
      const stdout = proc.standardOutput;
      const stderr = proc.standardError;
      stdout?.on("data", onData);
      stderr?.on("data", onData);
      const kill = () => proc.kill();
      signal?.addEventListener("abort", kill, { once: true });
      // 停止 pressed while the container started: the listener came too late to hear it.
      if (signal?.aborted) kill();
      try {
        const { exitCode, timedOut } = await proc.wait();
        await Promise.all([ended(stdout, 1000), ended(stderr, 1000)]);
        if (signal?.aborted) throw new Error("aborted");
        if (timedOut) throw new Error(`timeout:${timeout}`);
        return { exitCode };
      } finally {
        signal?.removeEventListener("abort", kill);
      }
    },
  };
}
