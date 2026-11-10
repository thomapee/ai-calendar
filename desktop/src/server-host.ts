import { app, utilityProcess, type UtilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Log } from "./log";
import { backoffMs, waitForHealth } from "./readiness";
import { serverEnv } from "./server-env";
import type { StartupErrorInfo } from "./startup-error";

/** Thrown by `startServer` when the database migration failed; the server is stopped. */
export class MigrationFailedError extends Error {
  constructor(readonly info: StartupErrorInfo) {
    super(`Database migration failed: ${info.message}`);
    this.name = "MigrationFailedError";
  }
}

export type ServerMessage = { type: "api-key"; key: string | null };

export type ServerHandle = {
  origin: string;
  token: string;
  /** Bearer token of the /mcp endpoint, for the agent. */
  mcpToken: string;
  /** Token of the /llm proxy, for the agent: its API key and fetch key. */
  proxyToken: string;
  port: number;
  /** PID of the current server process, if one is running. */
  readonly pid: number | undefined;
  post(msg: ServerMessage): void;
  stop(): Promise<void>;
};

const MAX_RESTARTS = 3;
const START_TIMEOUT_MS = 30_000;

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

function serverDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "server")
    : path.join(__dirname, "..", "build", "server");
}

/** Appends each line of a server output stream to the log. */
function pipeLines(stream: NodeJS.ReadableStream | null, log: Log): void {
  if (!stream) return;
  createInterface({ input: stream, crlfDelay: Infinity }).on("line", (line) =>
    log.write(`[server] ${line}`),
  );
}

/** Starts the staged Next standalone server in a utility process on a free loopback port. */
export async function startServer(opts: {
  onGaveUp?: () => void;
  /** Receives the server's stdout and stderr; the launch token is redacted from it. */
  log: Log;
  /** The /mcp endpoint answered a Bearer tools/list: the agent loaded the planner tools. */
  onMcpToolsListed?: () => void;
  /** The desktop test hooks are on: pass the test-only env names (`serverEnv`). */
  testHooks?: boolean;
}): Promise<ServerHandle> {
  const port = await freePort();
  const token = randomBytes(32).toString("base64url");
  const mcpToken = randomBytes(32).toString("base64url");
  const proxyToken = randomBytes(32).toString("base64url");
  opts.log.addSecret(token);
  opts.log.addSecret(mcpToken);
  opts.log.addSecret(proxyToken);
  const dir = serverDir();
  const env = serverEnv({
    port,
    token,
    mcpToken,
    proxyToken,
    dbPath: path.join(app.getPath("userData"), "planner.db"),
    baseEnv: process.env,
    testHooks: opts.testHooks,
  });
  const origin = `http://127.0.0.1:${port}`;

  let child: UtilityProcess | null = null;
  let stopping = false;
  let restarts = 0;
  let started = false;
  let lastKey: ServerMessage | null = null;

  const spawn = (): UtilityProcess => {
    const proc = utilityProcess.fork(path.join(dir, "server-entry.cjs"), [], {
      cwd: dir,
      env,
      serviceName: "planner-server",
      stdio: "pipe",
    });
    pipeLines(proc.stdout, opts.log);
    pipeLines(proc.stderr, opts.log);
    proc.on("message", (msg: unknown) => {
      if ((msg as { type?: unknown } | null)?.type === "mcp-tools-listed")
        opts.onMcpToolsListed?.();
    });
    child = proc;
    if (lastKey) proc.postMessage(lastKey);
    proc.once("exit", (code) => {
      if (stopping || child !== proc) return;
      child = null;
      if (restarts >= MAX_RESTARTS) {
        console.error(`Server exited (code ${code}); giving up.`);
        if (started) opts.onGaveUp?.();
        return;
      }
      restarts += 1;
      const delay = backoffMs(restarts);
      console.error(
        `Server exited (code ${code}); restart ${restarts}/${MAX_RESTARTS} in ${delay} ms.`,
      );
      setTimeout(() => {
        if (stopping) return;
        const next = spawn();
        // A restart that answers health clears the count, so only crashes in a row give up.
        void waitForHealth({
          url: origin,
          token,
          timeoutMs: START_TIMEOUT_MS,
          fetchImpl: fetch,
        }).then((health) => {
          if (health.ready && child === next) restarts = 0;
        });
      }, delay);
    });
    return proc;
  };

  const stop = async (): Promise<void> => {
    stopping = true;
    const proc = child;
    child = null;
    if (!proc) return;
    await new Promise<void>((resolve) => {
      proc.once("exit", () => resolve());
      if (!proc.kill()) resolve();
    });
  };

  spawn();
  const health = await waitForHealth({
    url: origin,
    token,
    timeoutMs: START_TIMEOUT_MS,
    fetchImpl: fetch,
  });
  if (!health.ready) {
    await stop();
    if (health.startupError)
      throw new MigrationFailedError(health.startupError);
    throw new Error("The planner server did not become ready in time.");
  }

  started = true;
  return {
    origin,
    token,
    mcpToken,
    proxyToken,
    port,
    get pid() {
      return child?.pid;
    },
    post(msg) {
      lastKey = msg;
      child?.postMessage(msg);
    },
    stop,
  };
}
