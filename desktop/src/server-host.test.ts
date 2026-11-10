// @vitest-environment node
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Readiness from "./readiness";

const fake = vi.hoisted(() => ({
  procs: [] as EventEmitter[],
  health: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, getPath: () => "C:\\userData" },
  utilityProcess: {
    fork: () => {
      const proc = Object.assign(new EventEmitter(), {
        stdout: null,
        stderr: null,
        pid: 1,
        postMessage: () => {},
        kill: () => true,
      });
      fake.procs.push(proc);
      return proc;
    },
  },
}));
vi.mock("./readiness", async (original) => ({
  ...(await original<typeof Readiness>()),
  waitForHealth: fake.health,
}));

import { startServer } from "./server-host";

const log = { addSecret: () => {}, write: () => {} } as never;

/** Crashes the current server and waits past the longest backoff for its restart. */
async function crash(): Promise<void> {
  fake.procs.at(-1)!.emit("exit", 1);
  await vi.advanceTimersByTimeAsync(10_000);
}

describe("startServer restarts", () => {
  beforeEach(() => {
    fake.procs.length = 0;
    fake.health.mockReset().mockResolvedValue({ ready: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps restarting when each restarted server proved healthy", async () => {
    const onGaveUp = vi.fn();
    await startServer({ log, onGaveUp });
    vi.useFakeTimers();
    for (let i = 0; i < 4; i += 1) await crash();
    expect(onGaveUp).not.toHaveBeenCalled();
    expect(fake.procs).toHaveLength(5);
  });

  it("gives up after three restarts that never became healthy", async () => {
    const onGaveUp = vi.fn();
    await startServer({ log, onGaveUp });
    fake.health.mockResolvedValue({ ready: false });
    vi.useFakeTimers();
    for (let i = 0; i < 4; i += 1) await crash();
    expect(onGaveUp).toHaveBeenCalledOnce();
    expect(fake.procs).toHaveLength(4);
  });
});
