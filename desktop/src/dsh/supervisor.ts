import { spawn as spawnChild, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { createInterface } from "node:readline";
import { backoffMs } from "../readiness";
import { parseDshUrl, type DshLaunch } from "./launch";
import type { DshRpc } from "./rpc";

// Electron-free on purpose, like approval-host.ts: a plain Node script can drive it.

export const FIRST_BOOT_TIMEOUT_MS = 180_000;
export const WARM_BOOT_TIMEOUT_MS = 60_000;
export const MAX_RESTARTS = 3;

export type DshStatus =
  | { state: "idle"; settingsWritable: boolean }
  | { state: "starting"; startedAt: number; settingsWritable: boolean }
  | { state: "ready"; url: string; settingsWritable: boolean }
  | { state: "failed"; settingsWritable: boolean };

export type DshOutput = {
  line(text: string): void;
  /** The process is gone (exit, or a spawn that failed). */
  exit(reason: string): void;
};

export type SupervisorDeps = {
  /**
   * A fresh launch for one attempt: a new free port each time, and `instance` passed to dsh as
   * PLANNER_GATE_INSTANCE so the gate's hello names the process that sent it.
   */
  prepare(instance: string): Promise<{ launch: DshLaunch; port: number }>;
  spawn(launch: DshLaunch, on: DshOutput): { pid: number | undefined };
  /** Kills the process tree of a PID this supervisor spawned. */
  kill(pid: number): void;
  connect(url: string): Promise<DshRpc>;
  workspace: string;
  welcomeVersion: string;
  /** True until an install's dsh has been ready once (its home is still cold). */
  isFirstBoot(): boolean;
  markBooted(): void;
  onChange(status: DshStatus): void;
  log(line: string): void;
  /** Adds a value to the log's redaction list. */
  addSecret(secret: string): void;
};

type Attempt = {
  port: number;
  pid: number | undefined;
  /** The process is gone: its PID may belong to another process now, never kill it. */
  exited: boolean;
  instance: string;
  spawnedAt: number;
  url: string | null;
  hello: number | null;
  mcp: number | null;
  urlAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
  finishing: boolean;
};

/**
 * Runs dsh and decides when it is usable. Ready needs three signals from the same process:
 * its `dsh web:` URL line, the planner-gate's hello at the approval host, and the planner
 * MCP server answering dsh's Bearer `tools/list` (dsh's MCP client does not fail the boot when
 * that server is down, so the URL line alone does not prove the tools loaded).
 */
export class DshSupervisor {
  private current: DshStatus = { state: "idle", settingsWritable: false };
  /** Bumped whenever the running attempt is abandoned; stale callbacks compare it. */
  private generation = 0;
  private attempt: Attempt | null = null;
  private restarts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private runStartedAt = 0;

  constructor(private readonly deps: SupervisorDeps) {}

  status(): DshStatus {
    return this.current;
  }

  /** Starts dsh unless it is already starting or ready. */
  start(): void {
    if (this.current.state === "starting" || this.current.state === "ready")
      return;
    this.restarts = 0;
    this.beginRun();
  }

  /** Kills any running dsh and starts again with a fresh restart count. */
  restart(): void {
    this.abandon();
    this.restarts = 0;
    this.beginRun();
  }

  /** Kills dsh (`taskkill /T /F` on the spawned PID) and stays idle. */
  stop(): void {
    this.abandon();
    this.set({ state: "idle", settingsWritable: false });
  }

  /** The planner-gate's hello reached the approval host; only the current attempt's counts. */
  hello(instance?: string): void {
    const a = this.attempt;
    if (!a || a.hello !== null || instance !== a.instance) return;
    a.hello = Date.now();
    this.check();
  }

  /**
   * The planner MCP server answered a Bearer `tools/list` (received at `at`). One received
   * before the current attempt spawned belongs to an earlier dsh.
   */
  mcpToolsListed(at: number = Date.now()): void {
    const a = this.attempt;
    if (!a || a.mcp !== null || at < a.spawnedAt) return;
    a.mcp = Date.now();
    this.check();
  }

  private set(status: DshStatus): void {
    this.current = status;
    this.deps.onChange(status);
  }

  private beginRun(): void {
    this.runStartedAt = Date.now();
    this.set({
      state: "starting",
      startedAt: this.runStartedAt,
      settingsWritable: false,
    });
    void this.launch();
  }

  /** Invalidates the attempt and any pending retry, killing its process. */
  private abandon(): void {
    this.generation += 1;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const a = this.attempt;
    this.attempt = null;
    if (a?.timer) clearTimeout(a.timer);
    if (a?.pid !== undefined && !a.exited) this.deps.kill(a.pid);
  }

  private async launch(): Promise<void> {
    const gen = ++this.generation;
    const instance = randomBytes(16).toString("base64url");
    let prepared: { launch: DshLaunch; port: number };
    try {
      prepared = await this.deps.prepare(instance);
    } catch (error) {
      if (gen === this.generation)
        this.fail(`prepare failed: ${String(error)}`);
      return;
    }
    if (gen !== this.generation) return;
    const a: Attempt = {
      port: prepared.port,
      pid: undefined,
      exited: false,
      instance,
      spawnedAt: Date.now(),
      url: null,
      hello: null,
      mcp: null,
      urlAt: null,
      timer: null,
      finishing: false,
    };
    this.attempt = a;
    const timeoutMs = this.deps.isFirstBoot()
      ? FIRST_BOOT_TIMEOUT_MS
      : WARM_BOOT_TIMEOUT_MS;
    a.timer = setTimeout(() => {
      if (gen !== this.generation) return;
      this.fail(
        `not ready within ${timeoutMs / 1000} s (url ${a.url !== null}, hello ${a.hello !== null}, mcp ${a.mcp !== null})`,
      );
    }, timeoutMs);
    try {
      const child = this.deps.spawn(prepared.launch, {
        line: (text) => {
          if (gen === this.generation) this.onLine(a, text);
        },
        exit: (reason) => {
          a.exited = true;
          if (gen === this.generation) this.fail(`exited (${reason})`);
        },
      });
      a.pid = child.pid;
      this.deps.log(`dsh started (pid ${child.pid}, port ${a.port})`);
    } catch (error) {
      if (gen === this.generation) this.fail(`spawn failed: ${String(error)}`);
    }
  }

  private onLine(a: Attempt, text: string): void {
    const url = parseDshUrl(text);
    if (url !== null) {
      // A dsh URL carries its connection token: redact it before the line is logged, any port.
      const token = new URL(url).searchParams.get("token");
      if (token) this.deps.addSecret(token);
      this.deps.addSecret(url);
      if (a.url === null && new URL(url).port === String(a.port)) {
        a.url = url;
        a.urlAt = Date.now();
      }
    }
    this.deps.log(`[dsh] ${text}`);
    if (a.url !== null) this.check();
  }

  private check(): void {
    const a = this.attempt;
    if (
      !a ||
      a.finishing ||
      a.url === null ||
      a.hello === null ||
      a.mcp === null
    )
      return;
    a.finishing = true;
    if (a.timer) clearTimeout(a.timer);
    a.timer = null;
    void this.finishReady(a, this.generation);
  }

  /** The idempotent settings and workspace calls (ruling R5), then ready. */
  private async finishReady(a: Attempt, gen: number): Promise<void> {
    const signalsAt = Date.now();
    const results: boolean[] = [];
    let rpc: DshRpc | null = null;
    try {
      rpc = await this.deps.connect(a.url!);
    } catch (error) {
      this.deps.log(`dsh RPC connect failed: ${String(error)}`);
    }
    const calls: Array<[string, unknown]> = [
      [
        "settings/mutate",
        {
          args: {
            ns: "ui-settings-general",
            ops: [
              {
                op: "set",
                path: ["welcomeNoticeVersion"],
                value: this.deps.welcomeVersion,
              },
            ],
          },
        },
      ],
      [
        "settings/mutate",
        {
          args: {
            ns: "locale",
            ops: [{ op: "set", path: ["preference"], value: "zh-TW" }],
          },
        },
      ],
      [
        "workspace/create",
        { args: { request: { path: this.deps.workspace } } },
      ],
    ];
    for (const [method, payload] of calls) {
      if (gen !== this.generation) return;
      if (!rpc) {
        results.push(false);
        continue;
      }
      try {
        await rpc(method, payload);
        results.push(true);
      } catch (error) {
        this.deps.log(`dsh ${method} failed: ${String(error)}`);
        results.push(false);
      }
    }
    if (gen !== this.generation) return;
    const done = Date.now();
    const s = (t: number | null) =>
      t === null ? "-" : ((t - a.spawnedAt) / 1000).toFixed(1);
    this.deps.log(
      `dsh ready in ${s(done)} s after spawn (${((done - this.runStartedAt) / 1000).toFixed(1)} s since start): url ${s(a.urlAt)}, hello ${s(a.hello)}, mcp ${s(a.mcp)}, rpc ${((done - signalsAt) / 1000).toFixed(1)} s`,
    );
    if (this.deps.isFirstBoot()) this.deps.markBooted();
    this.set({
      state: "ready",
      url: a.url!,
      settingsWritable: results.every(Boolean),
    });
  }

  /** The attempt failed: retry with backoff, or give up after MAX_RESTARTS. */
  private fail(reason: string): void {
    this.abandon();
    if (this.restarts >= MAX_RESTARTS) {
      this.deps.log(`dsh ${reason}; giving up after ${MAX_RESTARTS} restarts`);
      this.set({ state: "failed", settingsWritable: false });
      return;
    }
    this.restarts += 1;
    const delay = backoffMs(this.restarts);
    this.deps.log(
      `dsh ${reason}; restart ${this.restarts}/${MAX_RESTARTS} in ${delay} ms`,
    );
    if (this.current.state !== "starting") {
      // A crash after ready starts a new run for the elapsed-time display.
      this.runStartedAt = Date.now();
      this.set({
        state: "starting",
        startedAt: this.runStartedAt,
        settingsWritable: false,
      });
    }
    const gen = this.generation;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (gen === this.generation) void this.launch();
    }, delay);
  }
}

/** Spawns dsh with its output piped line by line; the process has no console window. */
export function spawnDsh(
  launch: DshLaunch,
  on: DshOutput,
): { pid: number | undefined } {
  const child = spawnChild(launch.command, launch.args, {
    cwd: launch.cwd,
    env: launch.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let gone = false;
  const exit = (reason: string) => {
    if (gone) return;
    gone = true;
    on.exit(reason);
  };
  child.once("error", (error) => exit(`spawn error: ${error.message}`));
  child.once("exit", (code, signal) => exit(`code ${code ?? signal}`));
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream, crlfDelay: Infinity }).on("line", (l) =>
      on.line(l),
    );
  }
  return { pid: child.pid };
}

/** `taskkill /PID <pid> /T /F`: dsh with the shells and tools it started. */
export function killTree(pid: number): void {
  const taskkill = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "taskkill.exe",
  );
  spawnSync(taskkill, ["/PID", String(pid), "/T", "/F"], {
    windowsHide: true,
  });
}
