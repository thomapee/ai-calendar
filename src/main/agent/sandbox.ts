import type { PowerShellOperations } from "@earendil-works/pi-coding-agent";
import type * as MxcModule from "@microsoft/mxc-sdk/v1";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { insideAny } from "./guard";

export type Mxc = Pick<typeof MxcModule, "spawn" | "getPlatformSupport">;

let loaded: Promise<Mxc | null> | null = null;

/**
 * Microsoft's MXC when this Windows runs its process containers (AppContainer), else null: the
 * AI's PowerShell then runs as the student, with only the checks of `refusal`.
 */
export function loadMxc(): Promise<Mxc | null> {
  loaded ??= import("@microsoft/mxc-sdk/v1").then(
    (mxc) => (supportsContainers(mxc) ? mxc : null),
    () => null,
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
  /** Its own scratch folder: TEMP, Python's and matplotlib's caches, Recycle Bin requests. */
  temp: string;
  /** Sends a file to the Recycle Bin, which the container cannot reach (`shell.trashItem`). */
  trashItem: (fullPath: string) => Promise<void>;
  /** Whether a path is one the Recycle Bin requests may not take: 教材, the app's own folders. */
  keep: (fullPath: string) => boolean;
  /** Keeps a file as it is, for 還原檔案, before the bundled Python overwrites it. */
  snapshot: (fullPath: string) => Promise<void>;
};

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
const UTF8_OUTPUT_PREFIX =
  "try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}\n";
const WINDOWS_POWERSHELL_EXIT_SUFFIX =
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

/** Host variables the container keeps: what finds programs and sets up the bundled Python. */
const KEPT = /^(?:path|pathext|pythonnousersite|pythonutf8|matplotlibrc)$/i;

/**
 * The container's variables over its own defaults (which point the profile folders inside it):
 * PATH and the Python settings from `env`, caches and TEMP in `temp`, and for the prelude where
 * to ask for the Recycle Bin (`AI_CALENDAR_TRASH`) and which folders it may write
 * (`AI_CALENDAR_ROOTS`).
 */
export function sandboxEnv(
  env: NodeJS.ProcessEnv,
  temp: string,
  channel: string,
  roots: readonly string[],
): Record<string, string> {
  const kept = Object.entries(env).filter(
    (entry): entry is [string, string] =>
      KEPT.test(entry[0]) && entry[1] !== undefined,
  );
  return {
    ...Object.fromEntries(kept),
    TEMP: temp,
    TMP: temp,
    PYTHONPYCACHEPREFIX: path.join(temp, "pycache"),
    MPLCONFIGDIR: path.join(temp, "matplotlib"),
    AI_CALENDAR_TRASH: channel,
    AI_CALENDAR_ROOTS: roots.join(";"),
  };
}

/**
 * Sends `target` to the Recycle Bin for the container: 0 when it went, 5 (access denied) when it
 * is not inside one of `roots` by its real path (a junction cannot point it elsewhere), is a root
 * itself or is one `policy` keeps, 1 when it failed.
 */
async function trashFor(
  target: string,
  roots: readonly string[],
  policy: Pick<SandboxPolicy, "trashItem" | "keep">,
): Promise<number> {
  if (
    !path.isAbsolute(target) ||
    !insideAny(target, roots) ||
    roots.some((root) => insideAny(root, [target])) ||
    policy.keep(target)
  )
    return 5;
  try {
    await policy.trashItem(target);
    return 0;
  } catch {
    return 1;
  }
}

/** Keeps `target` for 還原檔案: 0 when kept, 5 when it is not a file inside one of `roots`. */
async function snapshotFor(
  target: string,
  roots: readonly string[],
  policy: Pick<SandboxPolicy, "snapshot">,
): Promise<number> {
  if (!path.isAbsolute(target) || !insideAny(target, roots)) return 5;
  try {
    await policy.snapshot(target);
    return 0;
  } catch {
    return 1;
  }
}

/**
 * Answers the container's requests in `channel` while a command runs: `<id>.req` (the prelude
 * and the bundled Python) asks for the Recycle Bin, `<id>.keep` (the bundled Python) for a copy
 * before an overwrite; each holds a path, and `<id>.res` gets the result code. Returns the
 * function that stops it, after answering what is left.
 */
function serveRequests(
  channel: string,
  roots: readonly string[],
  policy: Pick<SandboxPolicy, "trashItem" | "keep" | "snapshot">,
): () => Promise<void> {
  let busy: Promise<void> = Promise.resolve();
  const answer = async () => {
    const names = await readdir(channel).catch(() => [] as string[]);
    for (const name of names) {
      const kind = path.extname(name);
      if (kind !== ".req" && kind !== ".keep") continue;
      const request = path.join(channel, name);
      const target = (await readFile(request, "utf8").catch(() => "")).trim();
      await rm(request, { force: true });
      const code =
        kind === ".req"
          ? await trashFor(target, roots, policy)
          : await snapshotFor(target, roots, policy);
      const result = path.join(channel, `${path.basename(name, kind)}.res`);
      await writeFile(`${result}.tmp`, String(code));
      await rename(`${result}.tmp`, result);
    }
  };
  const tick = () => {
    busy = busy.then(answer, answer);
  };
  const timer = setInterval(tick, 50);
  return async () => {
    clearInterval(timer);
    tick();
    await busy.catch(() => undefined);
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
 * open. Timeouts and 停止 kill the container's processes, and errors read as Pi's own.
 */
export function sandboxedOperations(
  mxc: Mxc,
  shell: () => ShellConfig,
  policy: SandboxPolicy,
): PowerShellOperations {
  return {
    exec: async (command, cwd, { onData, signal, timeout, env }) => {
      if (signal?.aborted) throw new Error("aborted");
      for (const dir of ["pycache", "matplotlib"])
        await mkdir(path.join(policy.temp, dir), { recursive: true });
      const channel = await mkdtemp(path.join(policy.temp, "trash-"));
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
      const proc = await mxc
        .spawn({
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
          environment: sandboxEnv(
            env ?? process.env,
            policy.temp,
            channel,
            roots,
          ),
        })
        .catch(async (err: unknown) => {
          await rm(channel, { recursive: true, force: true });
          throw err;
        });
      const stdout = proc.standardOutput;
      const stderr = proc.standardError;
      stdout?.on("data", onData);
      stderr?.on("data", onData);
      const stopTrash = serveRequests(channel, roots, policy);
      let timedOut = false;
      const kill = () => proc.kill();
      const timer =
        timeout !== undefined
          ? setTimeout(() => {
              timedOut = true;
              kill();
            }, timeout * 1000)
          : undefined;
      signal?.addEventListener("abort", kill, { once: true });
      // 停止 pressed while the container started: the listener came too late to hear it.
      if (signal?.aborted) kill();
      try {
        const { exitCode } = await proc.wait();
        await Promise.all([ended(stdout, 1000), ended(stderr, 1000)]);
        if (signal?.aborted) throw new Error("aborted");
        if (timedOut) throw new Error(`timeout:${timeout}`);
        return { exitCode };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", kill);
        await stopTrash();
        await rm(channel, { recursive: true, force: true });
      }
    },
  };
}

/** A program `runContained` runs: what it may read, the one folder it writes, how long it may take. */
export type ContainedRun = {
  exe: string;
  args: string[];
  readonly: readonly string[];
  /** Its working and TEMP folder, the only one it writes. */
  scratch: string;
  timeoutMs: number;
  signal?: AbortSignal;
};

/**
 * Runs a program in an MXC process container with no network, reading only `readonly` and
 * writing only `scratch`, and resolves to its exit code and output (`read_document`'s parsers:
 * a downloaded file that sets off a bug in one reaches nothing else). Throws "aborted" on 停止
 * and "timeout" past `timeoutMs`.
 */
export async function runContained(
  mxc: Mxc,
  run: ContainedRun,
): Promise<{ exitCode: number; stdout: Buffer; stderr: Buffer }> {
  if (run.signal?.aborted) throw new Error("aborted");
  const kept = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      KEPT.test(entry[0]) && entry[1] !== undefined,
  );
  const proc = await mxc.spawn({
    command: [run.exe, ...run.args].map(quoteArg).join(" "),
    workingDirectory: run.scratch,
    filesystem: {
      readwritePaths: [run.scratch],
      readonlyPaths: run.readonly.filter((dir) => existsSync(dir)),
      deniedPaths: [],
    },
    network: { egress: { default: "deny" } },
    ui: { disable: false },
    inheritDefaultEnvironment: true,
    environment: {
      ...Object.fromEntries(kept),
      TEMP: run.scratch,
      TMP: run.scratch,
      PYTHONDONTWRITEBYTECODE: "1",
    },
  });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  proc.standardOutput?.on("data", (b: Buffer) => out.push(b));
  proc.standardError?.on("data", (b: Buffer) => err.push(b));
  let timedOut = false;
  const kill = () => proc.kill();
  const timer = setTimeout(() => {
    timedOut = true;
    kill();
  }, run.timeoutMs);
  run.signal?.addEventListener("abort", kill, { once: true });
  if (run.signal?.aborted) kill();
  try {
    const { exitCode } = await proc.wait();
    await Promise.all([
      ended(proc.standardOutput, 1000),
      ended(proc.standardError, 1000),
    ]);
    if (run.signal?.aborted) throw new Error("aborted");
    if (timedOut) throw new Error("timeout");
    return { exitCode, stdout: Buffer.concat(out), stderr: Buffer.concat(err) };
  } finally {
    clearTimeout(timer);
    run.signal?.removeEventListener("abort", kill);
  }
}
