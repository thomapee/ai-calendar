// @vitest-environment node
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGeminiLaunch, type GeminiLaunch } from "./launch";
import { agentDirs, geminiPaths } from "./paths";
import { QuarantineError } from "./quarantine";
import {
  BOOT_TIMEOUT_MS,
  GeminiSupervisor,
  type RuntimeStatus,
  type SupervisorDeps,
} from "./supervisor";

const TOKEN = "proxy-token-123";
const BASE_URL = "http://127.0.0.1:40000/llm";

type AgentScript = {
  version?: string;
  /** Leave initialize unanswered. */
  silent?: boolean;
};

/** A fake Gemini CLI: answers initialize and authenticate on its stdio. */
class FakeChild extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  received: Array<{ id?: number; method?: string; params?: unknown }> = [];
  exited = false;
  constructor(
    public pid: number,
    script: AgentScript,
  ) {
    super();
    let buf = "";
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buf.slice(0, i)) as {
          id?: number;
          method?: string;
          params?: unknown;
        };
        buf = buf.slice(i + 1);
        this.received.push(msg);
        if (script.silent) continue;
        if (msg.method === "initialize")
          this.reply(msg.id!, {
            protocolVersion: 1,
            agentInfo: {
              name: "gemini-cli",
              version: script.version ?? "0.68.0",
            },
          });
        if (msg.method === "authenticate") this.reply(msg.id!, {});
      }
    });
  }
  reply(id: number, result: unknown) {
    this.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
  }
  exit(code = 1) {
    this.exited = true;
    this.stdout.end();
    this.emit("exit", code, null);
  }
}

const tmp: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

function setup(scripts: AgentScript[] = []) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gemini-sup-"));
  tmp.push(dir);
  const children: FakeChild[] = [];
  const launches: GeminiLaunch[] = [];
  const killed: number[] = [];
  const statuses: RuntimeStatus[] = [];
  const logs: string[] = [];
  let nextPid = 100;
  const deps: SupervisorDeps = {
    prepare: () =>
      Promise.resolve(
        buildGeminiLaunch({
          paths: geminiPaths({
            packaged: false,
            resourcesPath: "unused",
            desktopDir: "C:\\repo\\desktop",
          }),
          dirs: agentDirs(dir),
          workspace: "C:\\Users\\X\\Documents\\AI日曆工作區",
          includeDirs: [],
          baseEnv: { PATH: "C:\\Windows", PLANNER_PROXY_TOKEN: TOKEN },
          realpath: (p) => p,
        }),
      ),
    spawn: (l) => {
      launches.push(l);
      const child = new FakeChild(nextPid++, scripts[children.length] ?? {});
      children.push(child);
      return child;
    },
    kill: (pid) => killed.push(pid),
    proxy: { baseUrl: BASE_URL, token: TOKEN },
    pidFile: path.join(dir, "agent.pid"),
    onRequest: () => Promise.resolve({}),
    onNotification: () => {},
    onChange: (s) => statuses.push(s),
    log: (l) => logs.push(l),
  };
  const sup = new GeminiSupervisor(deps);
  const state = () => sup.status().state;
  return { sup, children, launches, killed, statuses, logs, deps, state };
}

describe("GeminiSupervisor", () => {
  it('is ready after initialize and authenticate, the token only in _meta["api-key"]', async () => {
    const { sup, children, launches, state } = setup();
    sup.start();
    expect(state()).toBe("starting");
    await vi.waitFor(() => expect(state()).toBe("ready"));
    const [init, auth] = children[0]!.received;
    expect(init).toMatchObject({
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
      },
    });
    expect(auth).toMatchObject({
      method: "authenticate",
      params: {
        methodId: "gateway",
        _meta: { "api-key": TOKEN, gateway: { baseUrl: BASE_URL } },
      },
    });
    expect(launches[0]!.args.join(" ")).not.toContain(TOKEN);
    for (const v of Object.values(launches[0]!.env))
      expect(v).not.toContain(TOKEN);
    expect(sup.connection()).not.toBeNull();
  });

  it("fails when agentInfo.version is not 0.68.0, without restarting", async () => {
    const { sup, children, killed, state } = setup([{ version: "0.69.0" }]);
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("failed"));
    expect(killed).toEqual([children[0]!.pid]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(children).toHaveLength(1);
  });

  it("a QuarantineError in prepare fails at once with quarantine_failed, and restart() clears it", async () => {
    const t = setup();
    const prepare = t.deps.prepare.bind(t.deps);
    t.deps.prepare = () => Promise.reject(new QuarantineError("EBUSY"));
    t.sup.start();
    await vi.waitFor(() => expect(t.state()).toBe("failed"));
    expect(t.sup.status()).toEqual({
      state: "failed",
      error: "quarantine_failed",
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.children).toHaveLength(0);
    t.deps.prepare = prepare;
    t.sup.restart();
    await vi.waitFor(() => expect(t.state()).toBe("ready"));
    expect(t.sup.status()).toEqual({ state: "ready" });
  });

  it("restarts after an exit with backoff, at most 3 times without reaching ready, then failed", async () => {
    const { sup, children, state } = setup([
      {},
      { silent: true },
      { silent: true },
      { silent: true },
    ]);
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    children[0]!.exit();
    expect(state()).toBe("starting");
    await vi.advanceTimersByTimeAsync(999);
    expect(children).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(children).toHaveLength(2));
    children[1]!.exit();
    await vi.advanceTimersByTimeAsync(3000);
    await vi.waitFor(() => expect(children).toHaveLength(3));
    children[2]!.exit();
    await vi.advanceTimersByTimeAsync(9000);
    await vi.waitFor(() => expect(children).toHaveLength(4));
    children[3]!.exit();
    expect(state()).toBe("failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(children).toHaveLength(4);
  });

  it("reaching ready resets the count: a fifth crash after four recoveries still restarts", async () => {
    const { sup, children, state } = setup();
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    for (let i = 0; i < 5; i++) {
      children.at(-1)!.exit();
      expect(state()).toBe("starting");
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(children).toHaveLength(i + 2));
      await vi.waitFor(() => expect(state()).toBe("ready"));
    }
  });

  it("fails an attempt that is not ready within the boot timeout", async () => {
    const { sup, children, killed, state, logs } = setup([{ silent: true }]);
    sup.start();
    await vi.waitFor(() => expect(children).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(BOOT_TIMEOUT_MS);
    expect(killed).toEqual([children[0]!.pid]);
    expect(state()).toBe("starting");
    expect(logs.join("\n")).toMatch(/not ready within 30 s/);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(state()).toBe("ready"));
  });

  it("restart() resets the count", async () => {
    const { sup, children, state } = setup([
      {},
      { silent: true },
      { silent: true },
      { silent: true },
    ]);
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    for (let i = 0; i < 4; i++) {
      children.at(-1)!.exit();
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(state()).toBe("failed");
    sup.restart();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    children.at(-1)!.exit();
    expect(state()).toBe("starting");
  });

  it("stop() kills the spawned pid's tree, never a pid that already exited", async () => {
    const { sup, children, killed, state } = setup();
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    const stopping = sup.stop();
    children[0]!.exit(0);
    await stopping;
    expect(killed).toEqual([children[0]!.pid]);
    expect(state()).toBe("idle");
    expect(sup.connection()).toBeNull();

    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    children[1]!.exit();
    await sup.stop();
    expect(killed).toEqual([children[0]!.pid]);
  });

  it("writes the pid file on spawn and removes it on exit", async () => {
    const { sup, children, deps, state } = setup();
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    expect(readFileSync(deps.pidFile, "utf8").trim()).toBe(
      String(children[0]!.pid),
    );
    children[0]!.exit();
    expect(existsSync(deps.pidFile)).toBe(false);
  });

  it("logs stderr lines", async () => {
    const { sup, children, logs, state } = setup();
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    children[0]!.stderr.write("Loaded cached credentials.\r\n");
    await vi.waitFor(() =>
      expect(logs).toContain("[gemini] Loaded cached credentials."),
    );
  });

  it("start() while starting or ready does nothing", async () => {
    const { sup, children, state } = setup();
    sup.start();
    sup.start();
    await vi.waitFor(() => expect(state()).toBe("ready"));
    sup.start();
    expect(children).toHaveLength(1);
  });
});
