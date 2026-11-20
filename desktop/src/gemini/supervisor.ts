import { spawn as spawnChild } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";
import { backoffMs } from "../readiness";
import { AcpConnection } from "./acp";
import { GEMINI_VERSION, type GeminiLaunch } from "./launch";
import { QuarantineError } from "./quarantine";

// Electron-free on purpose: scripts and Vitest drive it directly.

export const BOOT_TIMEOUT_MS = 30_000;
export const MAX_RESTARTS = 3;

export type RuntimeStatus = {
  state: "idle" | "starting" | "ready" | "failed";
  startedAt?: number;
  /** Why it failed, when the student can fix it: the workspace `.gemini` could not be moved. */
  error?: "quarantine_failed";
};

/** The parts of a ChildProcess the supervisor uses (a fake in tests). */
export type ChildLike = {
  pid?: number | undefined;
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  once(
    event: "exit",
    listener: (code: number | null, signal: string | null) => void,
  ): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
};

export type SupervisorDeps = {
  /** A fresh launch for one attempt (kills a stale agent and rewrites its home first). */
  prepare(): Promise<GeminiLaunch>;
  spawn(launch: GeminiLaunch): ChildLike;
  /** Kills the process tree of a PID this supervisor spawned. */
  kill(pid: number): void;
  /** Our `/llm` proxy; the token is all Gemini CLI ever holds. */
  proxy: { baseUrl: string; token: string };
  pidFile: string;
  onRequest(method: string, params: unknown): Promise<unknown>;
  onNotification(method: string, params: unknown): void;
  onChange(status: RuntimeStatus): void;
  log(line: string): void;
};

type Attempt = {
  pid: number | undefined;
  /** The process is gone: its PID may belong to another process now, never kill it. */
  exited: boolean;
  exitedPromise: Promise<void>;
  connection: AcpConnection | null;
  timer: ReturnType<typeof setTimeout> | null;
};

type InitializeResult = {
  protocolVersion?: unknown;
  agentInfo?: { version?: unknown };
};

/**
 * Runs Gemini CLI and decides when it is usable: ready once `initialize` answers protocol 1
 * with the pinned version and `authenticate` with the proxy token resolves.
 */
export class GeminiSupervisor {
  private current: RuntimeStatus = { state: "idle" };
  /** Bumped whenever the running attempt is abandoned; stale callbacks compare it. */
  private generation = 0;
  private attempt: Attempt | null = null;
  private restarts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: SupervisorDeps) {}

  status(): RuntimeStatus {
    return this.current;
  }

  /** The ACP connection while ready, else null. */
  connection(): AcpConnection | null {
    return this.current.state === "ready"
      ? (this.attempt?.connection ?? null)
      : null;
  }

  /** Starts Gemini CLI unless it is already starting or ready. */
  start(): void {
    if (this.current.state === "starting" || this.current.state === "ready")
      return;
    this.restarts = 0;
    this.beginRun();
  }

  /** Kills any running agent and starts again with a fresh restart count. */
  restart(): void {
    void this.abandon();
    this.restarts = 0;
    this.beginRun();
  }

  /** Kills the agent's tree and stays idle; resolves once it exited (at most 3 s). */
  async stop(): Promise<void> {
    const gone = this.abandon();
    this.set({ state: "idle" });
    await gone;
  }

  private set(status: RuntimeStatus): void {
    this.current = status;
    this.deps.onChange(status);
  }

  private beginRun(): void {
    this.set({ state: "starting", startedAt: Date.now() });
    void this.launch();
  }

  /** Invalidates the attempt and any pending retry, killing its process. */
  private abandon(): Promise<void> {
    this.generation += 1;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const a = this.attempt;
    this.attempt = null;
    if (!a) return Promise.resolve();
    if (a.timer) clearTimeout(a.timer);
    a.connection?.close("agent stopped");
    if (a.pid === undefined || a.exited) return Promise.resolve();
    this.deps.kill(a.pid);
    return Promise.race([
      a.exitedPromise,
      new Promise<void>((r) => setTimeout(r, 3000)),
    ]);
  }

  private async launch(): Promise<void> {
    const gen = ++this.generation;
    let launch: GeminiLaunch;
    try {
      launch = await this.deps.prepare();
    } catch (error) {
      if (gen === this.generation)
        // Retrying cannot move a folder the student has open; they move it and press 重新啟動.
        this.fail(`prepare failed: ${String(error)}`, {
          final: error instanceof QuarantineError,
          error:
            error instanceof QuarantineError ? "quarantine_failed" : undefined,
        });
      return;
    }
    if (gen !== this.generation) return;
    let markExited!: () => void;
    const a: Attempt = {
      pid: undefined,
      exited: false,
      exitedPromise: new Promise<void>((r) => (markExited = r)),
      connection: null,
      timer: null,
    };
    this.attempt = a;
    a.timer = setTimeout(() => {
      if (gen === this.generation)
        this.fail(`not ready within ${BOOT_TIMEOUT_MS / 1000} s`);
    }, BOOT_TIMEOUT_MS);

    let child: ChildLike;
    try {
      child = this.deps.spawn(launch);
    } catch (error) {
      if (gen === this.generation) this.fail(`spawn failed: ${String(error)}`);
      return;
    }
    a.pid = child.pid;
    const exit = (reason: string) => {
      if (a.exited) return;
      a.exited = true;
      markExited();
      this.removePidFile(a.pid);
      a.connection?.close(`agent exited (${reason})`);
      if (gen === this.generation) this.fail(`exited (${reason})`);
    };
    child.once("error", (error) => exit(`spawn error: ${error.message}`));
    child.once("exit", (code, signal) => exit(`code ${code ?? signal}`));
    if (a.pid !== undefined) {
      try {
        writeFileSync(this.deps.pidFile, `${a.pid}\n`);
      } catch (error) {
        this.deps.log(`agent pid file not written: ${String(error)}`);
      }
    }
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on(
      "line",
      (line) => this.deps.log(`[gemini] ${line}`),
    );
    const connection = new AcpConnection(
      { stdin: child.stdin, stdout: child.stdout },
      {
        onRequest: (method, params) => this.deps.onRequest(method, params),
        onNotification: (method, params) =>
          this.deps.onNotification(method, params),
      },
    );
    a.connection = connection;
    this.deps.log(`agent started (pid ${a.pid})`);

    try {
      const init = await connection.request<InitializeResult>("initialize", {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
      });
      if (gen !== this.generation) return;
      const version = init?.agentInfo?.version;
      if (init?.protocolVersion !== 1 || version !== GEMINI_VERSION) {
        this.fail(
          `agent is protocol ${String(init?.protocolVersion)} version ${String(version)}, expected 1 and ${GEMINI_VERSION}`,
          { final: true },
        );
        return;
      }
      await connection.request("authenticate", {
        methodId: "gateway",
        _meta: {
          "api-key": this.deps.proxy.token,
          gateway: { baseUrl: this.deps.proxy.baseUrl },
        },
      });
    } catch (error) {
      if (gen === this.generation)
        this.fail(`handshake failed: ${String(error)}`);
      return;
    }
    if (gen !== this.generation) return;
    if (a.timer) clearTimeout(a.timer);
    a.timer = null;
    this.deps.log(`agent ready (pid ${a.pid})`);
    // MAX_RESTARTS counts failures in a row; a crash after recovering starts a fresh count.
    this.restarts = 0;
    this.set({ state: "ready" });
  }

  private removePidFile(pid: number | undefined): void {
    if (pid === undefined) return;
    try {
      // A later attempt may already have written its own PID.
      if (readFileSync(this.deps.pidFile, "utf8").trim() === String(pid))
        rmSync(this.deps.pidFile, { force: true });
    } catch {
      // the next launch's killStale checks the image path anyway
    }
  }

  /** The attempt failed: retry with backoff, or give up after MAX_RESTARTS (or at once). */
  private fail(
    reason: string,
    opts: { final?: boolean; error?: RuntimeStatus["error"] } = {},
  ): void {
    void this.abandon();
    if (opts.final || this.restarts >= MAX_RESTARTS) {
      this.deps.log(
        `agent ${reason}; giving up${opts.final ? "" : ` after ${MAX_RESTARTS} restarts`}`,
      );
      this.set(
        opts.error
          ? { state: "failed", error: opts.error }
          : { state: "failed" },
      );
      return;
    }
    this.restarts += 1;
    const delay = backoffMs(this.restarts);
    this.deps.log(
      `agent ${reason}; restart ${this.restarts}/${MAX_RESTARTS} in ${delay} ms`,
    );
    if (this.current.state !== "starting")
      this.set({ state: "starting", startedAt: Date.now() });
    const gen = this.generation;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (gen === this.generation) void this.launch();
    }, delay);
  }
}

/** Spawns Gemini CLI with piped stdio and no console window. */
export function spawnGemini(launch: GeminiLaunch): ChildLike {
  return spawnChild(launch.command, launch.args, {
    cwd: launch.cwd,
    env: launch.env,
    stdio: "pipe",
    windowsHide: true,
  });
}
