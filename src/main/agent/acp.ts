import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * A minimal Agent Client Protocol connection: JSON-RPC 2.0, one message per line, over the
 * stdio of an agent process (such as `agy acp`).
 */
export type AcpConnection = {
  /** `settled` runs as the answer comes, before what the agent sent after it is handled. */
  request<T = unknown>(
    method: string,
    params: unknown,
    settled?: () => void,
  ): Promise<T>;
  notify(method: string, params: unknown): void;
  /** `session/update` and other notifications from the agent. */
  onNotification(handler: (method: string, params: unknown) => void): void;
  /** Requests from the agent; an unhandled method is answered with "method not found". */
  onRequest(
    handler: (method: string, params: unknown) => Promise<unknown> | undefined,
  ): void;
  /** Resolves when the process exits, with what it wrote to stderr last. */
  closed: Promise<string>;
  /** Ends the process and what it started; resolves once it is gone, or after a few seconds. */
  close(): Promise<void>;
};

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};

/** The longest `close` waits for the process to be gone. */
const CLOSE_WAIT_MS = 3000;

/** Starts `command` with `args` and speaks ACP over its stdio. */
export function startAcp(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): AcpConnection {
  const child: ChildProcess = spawn(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  return connect(child);
}

/** ACP over an already started process. */
export function connect(child: ChildProcess): AcpConnection {
  let nextId = 1;
  const pending = new Map<number, Pending>();
  let notificationHandler: (method: string, params: unknown) => void = () =>
    undefined;
  let requestHandler: (
    method: string,
    params: unknown,
  ) => Promise<unknown> | undefined = () => undefined;
  let stderr = "";
  let exited = false;

  const write = (message: object) => {
    if (exited || !child.stdin?.writable) return;
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };

  const closed = new Promise<string>((resolve) => {
    const finish = (reason: string) => {
      if (exited) return;
      exited = true;
      for (const p of pending.values())
        p.reject(new AcpError(reason || "agent exited", -32099));
      pending.clear();
      resolve(reason);
    };
    child.once("error", (err) => finish(err.message));
    child.once("exit", () => finish(stderr.trim().split("\n").at(-1) ?? ""));
  });

  // Writing to an agent that just died fails with EPIPE, which unheard would crash the app; its
  // exit rejects what is pending.
  child.stdin?.on("error", () => undefined);
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000);
  });

  const lines = createInterface({ input: child.stdout! });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = msg.id;
    const method = typeof msg.method === "string" ? msg.method : null;
    if (method && id !== undefined && id !== null) {
      void answer(id, method, msg.params);
    } else if (method) {
      notificationHandler(method, msg.params);
    } else if (typeof id === "number") {
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      const error = msg.error as
        { message?: unknown; code?: unknown } | undefined;
      if (error)
        p.reject(
          new AcpError(
            typeof error.message === "string" ? error.message : "agent error",
            typeof error.code === "number" ? error.code : -32603,
          ),
        );
      else p.resolve(msg.result);
    }
  });

  async function answer(id: unknown, method: string, params: unknown) {
    try {
      const handled = requestHandler(method, params);
      if (!handled) {
        write({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
        return;
      }
      write({ jsonrpc: "2.0", id, result: (await handled) ?? null });
    } catch (err) {
      write({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }

  return {
    request: <T>(method: string, params: unknown, settled?: () => void) =>
      new Promise<T>((resolve, reject) => {
        if (exited) {
          settled?.();
          reject(new AcpError("agent exited", -32099));
          return;
        }
        const id = nextId++;
        pending.set(id, {
          resolve: (value) => {
            settled?.();
            resolve(value as T);
          },
          reject: (err) => {
            settled?.();
            reject(err);
          },
        });
        write({ jsonrpc: "2.0", id, method, params });
      }),
    notify: (method, params) => write({ jsonrpc: "2.0", method, params }),
    onNotification: (handler) => {
      notificationHandler = handler;
    },
    onRequest: (handler) => {
      requestHandler = handler;
    },
    closed,
    close: async () => {
      if (exited) return;
      // On Windows kill() ends the agent alone and leaves the processes it started running.
      if (process.platform === "win32" && child.pid !== undefined)
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        })
          .once("error", () => child.kill())
          .once("exit", (code) => {
            if (code !== 0) child.kill();
          });
      else child.kill();
      // Its working folder stays in use until it is gone (清空所有資料 moves that folder).
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        closed,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, CLOSE_WAIT_MS);
        }),
      ]);
      clearTimeout(timer);
    },
  };
}
