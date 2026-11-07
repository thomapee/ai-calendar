// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { backoffMs, waitForHealth } from "./readiness";

const res = (status: number) => new Response(null, { status });

describe("backoffMs", () => {
  it("backs off 1s, 3s, 9s", () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([1000, 3000, 9000]);
  });
});

describe("waitForHealth", () => {
  const base = { url: "http://127.0.0.1:5000", token: "tok", intervalMs: 1 };

  it("resolves ready once fetch answers 200 on its third call", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNREFUSED"))
      .mockResolvedValueOnce(res(503))
      .mockResolvedValueOnce(res(200));
    await expect(
      waitForHealth({ ...base, timeoutMs: 1000, fetchImpl }),
    ).resolves.toEqual({ ready: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("sends the token header to /api/health", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetchImpl = ((url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(res(200));
    }) as unknown as typeof fetch;
    await waitForHealth({ ...base, timeoutMs: 1000, fetchImpl });
    const [url, init] = calls[0]!;
    expect(url).toBe("http://127.0.0.1:5000/api/health");
    expect(new Headers(init?.headers).get("x-planner-token")).toBe("tok");
  });

  it("resolves false at timeout", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("down"));
    await expect(
      waitForHealth({ ...base, timeoutMs: 30, fetchImpl }),
    ).resolves.toEqual({ ready: false });
  });

  it("treats 503 as not ready", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(res(503));
    await expect(
      waitForHealth({ ...base, timeoutMs: 30, fetchImpl }),
    ).resolves.toEqual({ ready: false });
  });

  it("gives up at timeout even when fetch never settles", async () => {
    const fetchImpl = (() => new Promise(() => {})) as unknown as typeof fetch;
    const started = Date.now();
    await expect(
      waitForHealth({ ...base, timeoutMs: 50, fetchImpl }),
    ).resolves.toEqual({ ready: false });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("stops at once on a migration_failed 503 and returns its details", async () => {
    const body = {
      status: "migration_failed",
      dbPath: String.raw`C:\Users\王小明\planner.db`,
      backupPath: null,
      message: "boom",
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(Response.json(body, { status: 503 }));
    await expect(
      waitForHealth({ ...base, timeoutMs: 5000, fetchImpl }),
    ).resolves.toEqual({
      ready: false,
      startupError: {
        dbPath: body.dbPath,
        backupPath: null,
        message: "boom",
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps polling on a 503 with some other body", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ status: "starting" }, { status: 503 }),
      )
      .mockResolvedValueOnce(res(200));
    await expect(
      waitForHealth({ ...base, timeoutMs: 1000, fetchImpl }),
    ).resolves.toEqual({ ready: true });
  });
});
