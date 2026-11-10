import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DshLaunch } from "./launch";
import {
  DshSupervisor,
  WARM_BOOT_TIMEOUT_MS,
  FIRST_BOOT_TIMEOUT_MS,
  type DshStatus,
  type SupervisorDeps,
} from "./supervisor";

type Proc = {
  pid: number;
  port: number;
  instance: string;
  line(text: string): void;
  exit(reason: string): void;
};

const URL_OF = (port: number) => `http://127.0.0.1:${port}/?token=t${port}`;

function setup(over: Partial<SupervisorDeps> = {}) {
  const procs: Proc[] = [];
  const killed: number[] = [];
  const statuses: DshStatus[] = [];
  const rpcCalls: Array<{ method: string; payload: unknown }> = [];
  const logs: string[] = [];
  const secrets: string[] = [];
  let firstBoot = false;
  let booted = 0;
  let nextPid = 100;
  let nextPort = 5000;
  let pendingPort = 0;
  let pendingInstance = "";
  const failMethods = new Set<string>();
  const deps: SupervisorDeps = {
    prepare: (instance) => {
      pendingInstance = instance;
      pendingPort = nextPort++;
      const launch: DshLaunch = {
        command: "node.exe",
        args: [],
        cwd: "C:\\cwd",
        env: {},
      };
      return Promise.resolve({ launch, port: pendingPort });
    },
    spawn: (_launch, on) => {
      const proc: Proc = {
        pid: nextPid++,
        port: pendingPort,
        instance: pendingInstance,
        ...on,
      };
      procs.push(proc);
      return { pid: proc.pid };
    },
    kill: (pid) => killed.push(pid),
    connect: () =>
      Promise.resolve((method: string, payload: unknown) => {
        rpcCalls.push({ method, payload });
        return failMethods.has(method)
          ? Promise.reject(new Error(`${method} refused`))
          : Promise.resolve({});
      }),
    workspace: "C:\\Users\\王小明\\Documents\\學習排程工作區",
    welcomeVersion: "2026-09-28.1",
    isFirstBoot: () => firstBoot,
    markBooted: () => {
      booted += 1;
      firstBoot = false;
    },
    onChange: (s) => statuses.push(s),
    log: (line) => logs.push(line),
    addSecret: (s) => secrets.push(s),
    ...over,
  };
  const sup = new DshSupervisor(deps);
  const last = () => procs[procs.length - 1]!;
  return {
    sup,
    procs,
    killed,
    statuses,
    rpcCalls,
    logs,
    secrets,
    failMethods,
    last,
    setFirstBoot: (v: boolean) => (firstBoot = v),
    booted: () => booted,
    /** All three ready signals for the newest process. */
    signalAll: () => {
      last().line(`dsh web: ${URL_OF(last().port)}`);
      sup.hello(last().instance);
      sup.mcpToolsListed();
    },
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("DshSupervisor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts idle and goes to starting with its start time", async () => {
    const t = setup();
    expect(t.sup.status()).toEqual({ state: "idle", settingsWritable: false });
    t.sup.start();
    await flush();
    expect(t.sup.status()).toMatchObject({
      state: "starting",
      startedAt: Date.now(),
    });
    expect(t.procs).toHaveLength(1);
  });

  it("is ready only with the URL line, the hello and the planner MCP tools", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    await flush();
    expect(t.sup.status().state).toBe("starting");
    t.sup.hello(t.last().instance);
    await flush();
    expect(t.sup.status().state).toBe("starting");
    t.sup.mcpToolsListed();
    await flush();
    expect(t.sup.status()).toEqual({
      state: "ready",
      url: URL_OF(5000),
      settingsWritable: true,
    });
  });

  it("takes the signals in any order", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.sup.mcpToolsListed();
    t.sup.hello(t.last().instance);
    await flush();
    expect(t.sup.status().state).toBe("starting");
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    await flush();
    expect(t.sup.status().state).toBe("ready");
  });

  it("ignores a URL line for another port and redacts the URL before logging it", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().line(`dsh web: ${URL_OF(9)}`);
    t.sup.hello(t.last().instance);
    t.sup.mcpToolsListed();
    await flush();
    expect(t.sup.status().state).toBe("starting");
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    await flush();
    expect(t.sup.status().state).toBe("ready");
    expect(t.secrets).toContain("t5000");
    expect(t.secrets).toContain(URL_OF(5000));
    expect(t.logs.some((l) => l.includes("dsh web:"))).toBe(true);
  });

  it("after the signals sets the welcome version, zh-TW and the workspace, in order", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    expect(t.rpcCalls).toEqual([
      {
        method: "settings/mutate",
        payload: {
          args: {
            ns: "ui-settings-general",
            ops: [
              {
                op: "set",
                path: ["welcomeNoticeVersion"],
                value: "2026-09-28.1",
              },
            ],
          },
        },
      },
      {
        method: "settings/mutate",
        payload: {
          args: {
            ns: "locale",
            ops: [{ op: "set", path: ["preference"], value: "zh-TW" }],
          },
        },
      },
      {
        method: "workspace/create",
        payload: {
          args: {
            request: { path: "C:\\Users\\王小明\\Documents\\學習排程工作區" },
          },
        },
      },
    ]);
  });

  it("is still ready, but not settingsWritable, when one of those calls fails", async () => {
    const t = setup();
    t.failMethods.add("workspace/create");
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    expect(t.sup.status()).toEqual({
      state: "ready",
      url: URL_OF(5000),
      settingsWritable: false,
    });
  });

  it("is not settingsWritable when dsh's RPC cannot be reached", async () => {
    const t = setup({
      connect: () => Promise.reject(new Error("connect failed: HTTP 403")),
    });
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    expect(t.sup.status()).toMatchObject({
      state: "ready",
      settingsWritable: false,
    });
  });

  it("kills dsh and retries when no hello arrives within the warm boot timeout", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    t.sup.mcpToolsListed();
    await vi.advanceTimersByTimeAsync(WARM_BOOT_TIMEOUT_MS - 1);
    expect(t.killed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.killed).toEqual([100]);
    expect(t.procs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.procs).toHaveLength(2);
    expect(t.sup.status().state).toBe("starting");
  });

  it("gives the first boot of an install 180 s, later boots 60 s", async () => {
    expect(FIRST_BOOT_TIMEOUT_MS).toBe(180_000);
    expect(WARM_BOOT_TIMEOUT_MS).toBe(60_000);
    const t = setup();
    t.setFirstBoot(true);
    t.sup.start();
    await flush();
    await vi.advanceTimersByTimeAsync(WARM_BOOT_TIMEOUT_MS);
    expect(t.killed).toEqual([]);
    await vi.advanceTimersByTimeAsync(
      FIRST_BOOT_TIMEOUT_MS - WARM_BOOT_TIMEOUT_MS,
    );
    expect(t.killed).toEqual([100]);
  });

  it("marks the install booted on its first ready only", async () => {
    const t = setup();
    t.setFirstBoot(true);
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    expect(t.booted()).toBe(1);
    t.sup.restart();
    await flush();
    t.signalAll();
    await flush();
    expect(t.booted()).toBe(1);
  });

  it("backs off 1, 3 and 9 s, then fails after three restarts", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(999);
    expect(t.procs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.procs).toHaveLength(2);
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(2999);
    expect(t.procs).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.procs).toHaveLength(3);
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(8999);
    expect(t.procs).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.procs).toHaveLength(4);
    expect(t.sup.status().state).toBe("starting");
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.procs).toHaveLength(4);
    expect(t.sup.status()).toEqual({
      state: "failed",
      settingsWritable: false,
    });
    expect(t.statuses.at(-1)).toEqual({
      state: "failed",
      settingsWritable: false,
    });
  });

  it("keeps the run's start time across retries, so the elapsed time keeps counting", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    const startedAt = Date.now();
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sup.status()).toMatchObject({ state: "starting", startedAt });
  });

  it("restarts after a crash once ready", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    expect(t.sup.status().state).toBe("ready");
    t.last().exit("code 3");
    await flush();
    expect(t.sup.status().state).toBe("starting");
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.procs).toHaveLength(2);
  });

  it("does not take a signal that arrived for an earlier process", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.sup.hello(t.last().instance);
    t.sup.mcpToolsListed();
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(1000);
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    await flush();
    expect(t.sup.status().state).toBe("starting");
  });

  it("stops during starting: kills dsh, goes idle and never retries", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    const proc = t.last();
    t.sup.stop();
    expect(t.killed).toEqual([100]);
    expect(t.sup.status().state).toBe("idle");
    proc.exit("killed");
    proc.line(`dsh web: ${URL_OF(proc.port)}`);
    t.sup.hello(t.last().instance);
    t.sup.mcpToolsListed();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(t.procs).toHaveLength(1);
    expect(t.sup.status().state).toBe("idle");
  });

  it("stops during a backoff wait without spawning again", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().exit("code 1");
    t.sup.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.procs).toHaveLength(1);
    expect(t.sup.status().state).toBe("idle");
  });

  it("restarts from failed with a fresh count of three", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    for (let i = 0; i < 4; i++) {
      t.last().exit("code 1");
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(t.sup.status().state).toBe("failed");
    expect(t.procs).toHaveLength(4);
    t.sup.restart();
    await flush();
    expect(t.procs).toHaveLength(5);
    for (let i = 0; i < 3; i++) {
      t.last().exit("code 1");
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(t.procs).toHaveLength(8);
    expect(t.sup.status().state).toBe("starting");
    t.signalAll();
    await flush();
    expect(t.sup.status().state).toBe("ready");
  });

  it("restart kills a running dsh before starting a new one", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    t.sup.restart();
    await flush();
    expect(t.killed).toEqual([100]);
    expect(t.procs).toHaveLength(2);
    expect(t.sup.status().state).toBe("starting");
  });

  it("start is idempotent while starting or ready", async () => {
    const t = setup();
    t.sup.start();
    t.sup.start();
    await flush();
    expect(t.procs).toHaveLength(1);
    t.signalAll();
    await flush();
    t.sup.start();
    await flush();
    expect(t.procs).toHaveLength(1);
    expect(t.sup.status().state).toBe("ready");
  });

  it("counts a failed prepare or spawn as a failed attempt", async () => {
    let calls = 0;
    const t = setup({
      prepare: () => {
        calls += 1;
        return Promise.reject(new Error("no free port"));
      },
    });
    t.sup.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toBe(4);
    expect(t.sup.status().state).toBe("failed");
  });

  it("counts only a hello that carries the current attempt's instance", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    t.sup.mcpToolsListed();
    t.sup.hello();
    t.sup.hello("someone-else");
    await flush();
    expect(t.sup.status().state).toBe("starting");
    t.sup.hello(t.last().instance);
    await flush();
    expect(t.sup.status().state).toBe("ready");
  });

  it("gives each attempt its own instance", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    const first = t.last().instance;
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last().instance).not.toBe(first);
    expect(first).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    t.sup.mcpToolsListed();
    t.sup.hello(first);
    await flush();
    expect(t.sup.status().state).toBe("starting");
  });

  it("ignores an MCP signal received before the current attempt spawned", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    const before = Date.now() - 1;
    t.last().line(`dsh web: ${URL_OF(t.last().port)}`);
    t.sup.hello(t.last().instance);
    t.sup.mcpToolsListed(before);
    await flush();
    expect(t.sup.status().state).toBe("starting");
    t.sup.mcpToolsListed(Date.now());
    await flush();
    expect(t.sup.status().state).toBe("ready");
  });

  it("does not taskkill a process that already exited (its PID may be reused)", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().exit("code 1");
    await vi.advanceTimersByTimeAsync(1000);
    t.signalAll();
    await flush();
    t.last().exit("code 3");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.killed).toEqual([]);
    t.sup.stop();
    expect(t.killed).toEqual([102]);
  });

  it("redacts the token of any dsh web URL line, whatever its port", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.last().line(`dsh web: ${URL_OF(9)}`);
    expect(t.secrets).toContain("t9");
    const logged = t.logs.findIndex((l) => l.includes("t9"));
    expect(logged).toBeGreaterThanOrEqual(0);
  });

  it("reports each change through onChange", async () => {
    const t = setup();
    t.sup.start();
    await flush();
    t.signalAll();
    await flush();
    expect(t.statuses.map((s) => s.state)).toEqual(["starting", "ready"]);
  });
});
