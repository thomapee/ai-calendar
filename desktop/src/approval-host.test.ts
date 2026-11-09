// @vitest-environment node
import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startApprovalHost, type ApprovalHost } from "./approval-host";
import type { ApprovalOutcome, ApprovalRequest } from "./approval-request";

let host: ApprovalHost | null = null;
afterEach(async () => {
  await host?.stop();
  host = null;
});

const good = (over: Record<string, unknown> = {}) => ({
  sessionId: "s1",
  toolName: "write",
  callId: "c1",
  args: { file_path: "C:\\x.txt" },
  truncated: false,
  kind: "ask",
  protected: false,
  ...over,
});

async function start(
  ask: (r: ApprovalRequest, signal?: AbortSignal) => Promise<ApprovalOutcome>,
  onHello = () => {},
  limits: { maxPending?: number; bodyTimeoutMs?: number } = {},
) {
  host = await startApprovalHost({ ask, onHello, ...limits });
  return host;
}

const post = (
  h: ApprovalHost,
  path: string,
  body: unknown,
  token: string | null = h.token,
) =>
  fetch(h.url + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("approval host", () => {
  it("binds to loopback and answers an approve with the outcome", async () => {
    const h = await start(() => Promise.resolve("allowed-once"));
    expect(h.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const res = await post(h, "/approve", good());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "allowed-once" });
  });

  it("rejects a wrong or missing token with 401 and never asks", async () => {
    const ask = vi.fn(() => Promise.resolve("allowed-once" as const));
    const h = await start(ask);
    expect((await post(h, "/approve", good(), "wrong")).status).toBe(401);
    expect((await post(h, "/approve", good(), null)).status).toBe(401);
    expect(ask).not.toHaveBeenCalled();
  });

  it("answers 413 to a body over 64 KB without asking", async () => {
    const ask = vi.fn(() => Promise.resolve("allowed-once" as const));
    const h = await start(ask);
    const res = await post(
      h,
      "/approve",
      good({ args: { command: "a".repeat(70 * 1024) } }),
    );
    expect(res.status).toBe(413);
    expect(ask).not.toHaveBeenCalled();
  });

  it("answers 413 to an oversize chunked body", async () => {
    const ask = vi.fn(() => Promise.resolve("allowed-once" as const));
    const h = await start(ask);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(70 * 1024)));
        controller.close();
      },
    });
    const res = await fetch(h.url + "/approve", {
      method: "POST",
      headers: { authorization: `Bearer ${h.token}` },
      body: stream,
      duplex: "half",
    });
    expect(res.status).toBe(413);
    expect(ask).not.toHaveBeenCalled();
  });

  it("answers 400 to malformed JSON or a bad request", async () => {
    const ask = vi.fn(() => Promise.resolve("allowed-once" as const));
    const h = await start(ask);
    expect((await post(h, "/approve", "{nope")).status).toBe(400);
    expect((await post(h, "/approve", good({ args: null }))).status).toBe(400);
    expect(ask).not.toHaveBeenCalled();
  });

  it("only serves POST /approve and POST /hello", async () => {
    const h = await start(() => Promise.resolve("allowed-once"));
    expect((await post(h, "/other", {})).status).toBe(404);
    const get = await fetch(h.url + "/approve", {
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(get.status).toBe(405);
  });

  it("calls onHello for a hello", async () => {
    const onHello = vi.fn();
    const h = await start(() => Promise.resolve("rejected"), onHello);
    const res = await post(h, "/hello", { type: "hello", version: "1" });
    expect(res.status).toBe(200);
    expect(onHello).toHaveBeenCalledTimes(1);
    expect(onHello).toHaveBeenLastCalledWith({ instance: undefined });
    await post(h, "/hello", { type: "hello", version: "1", instance: "abc" });
    expect(onHello).toHaveBeenLastCalledWith({ instance: "abc" });
    await post(h, "/hello", { type: "hello", version: "1", instance: 7 });
    expect(onHello).toHaveBeenLastCalledWith({ instance: undefined });
    onHello.mockClear();
    expect((await post(h, "/hello", { type: "x" })).status).toBe(400);
    expect((await post(h, "/hello", { type: "hello" }, "bad")).status).toBe(
      401,
    );
    expect(onHello).toHaveBeenCalledTimes(0);
  });

  it("serialises concurrent asks", async () => {
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = await start(async (r) => {
      events.push(`start ${r.callId}`);
      if (r.callId === "a") await gate;
      events.push(`end ${r.callId}`);
      return "allowed-once";
    });
    const a = post(h, "/approve", good({ callId: "a" }));
    await vi.waitFor(() => expect(events).toEqual(["start a"]));
    const b = post(h, "/approve", good({ callId: "b" }));
    await new Promise((r) => setTimeout(r, 100));
    expect(events).toEqual(["start a"]);
    release();
    await Promise.all([a, b]);
    expect(events).toEqual(["start a", "end a", "start b", "end b"]);
  });

  it("downgrades allow-session for a non-ask kind", async () => {
    const h = await start(() => Promise.resolve("allow-session"));
    const res = await post(h, "/approve", good({ kind: "escalation" }));
    expect(await res.json()).toEqual({ outcome: "rejected" });
    const ok = await post(h, "/approve", good());
    expect(await ok.json()).toEqual({ outcome: "allow-session" });
  });

  it("answers 500 when ask throws", async () => {
    const h = await start(() => Promise.reject(new Error("boom")));
    expect((await post(h, "/approve", good())).status).toBe(500);
  });

  it("downgrades allow-session whenever the request does not offer it", async () => {
    const h = await start(() => Promise.resolve("allow-session"));
    for (const over of [{ protected: true }, { truncated: true }]) {
      const res = await post(h, "/approve", good(over));
      expect(await res.json()).toEqual({ outcome: "rejected" });
    }
    const pwsh = await post(h, "/approve", good({ toolName: "pwsh" }));
    expect(await pwsh.json()).toEqual({ outcome: "rejected" });
  });

  it("still serves a request after an earlier ask threw", async () => {
    let calls = 0;
    const h = await start(() => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("boom"))
        : Promise.resolve("allowed-once");
    });
    expect((await post(h, "/approve", good())).status).toBe(500);
    const res = await post(h, "/approve", good());
    expect(await res.json()).toEqual({ outcome: "allowed-once" });
  });

  it("skips a queued ask whose caller hung up", async () => {
    const seen: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = await start(async (r) => {
      seen.push(r.callId);
      if (r.callId === "a") await gate;
      return "allowed-once";
    });
    const a = post(h, "/approve", good({ callId: "a" }));
    await vi.waitFor(() => expect(seen).toEqual(["a"]));
    const hangup = new AbortController();
    const b = fetch(h.url + "/approve", {
      method: "POST",
      headers: { authorization: `Bearer ${h.token}` },
      body: JSON.stringify(good({ callId: "b" })),
      signal: hangup.signal,
    }).catch(() => null);
    await new Promise((r) => setTimeout(r, 100));
    hangup.abort();
    await b;
    await new Promise((r) => setTimeout(r, 100));
    const c = post(h, "/approve", good({ callId: "c" }));
    release();
    await Promise.all([a, c]);
    expect(seen).toEqual(["a", "c"]);
  });

  it("aborts the signal of an open dialog when the caller hangs up", async () => {
    let signal: AbortSignal | undefined;
    const h = await start((_r, s) => {
      signal = s;
      return new Promise(() => {});
    });
    const hangup = new AbortController();
    const p = fetch(h.url + "/approve", {
      method: "POST",
      headers: { authorization: `Bearer ${h.token}` },
      body: JSON.stringify(good()),
      signal: hangup.signal,
    }).catch(() => null);
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal!.aborted).toBe(false);
    hangup.abort();
    await p;
    await vi.waitFor(() => expect(signal!.aborted).toBe(true));
  });

  it("answers 503 beyond the pending limit and recovers", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = await start(
      async () => {
        await gate;
        return "allowed-once";
      },
      undefined,
      { maxPending: 2 },
    );
    const first = [
      post(h, "/approve", good({ callId: "1" })),
      post(h, "/approve", good({ callId: "2" })),
    ];
    await new Promise((r) => setTimeout(r, 150));
    expect((await post(h, "/approve", good({ callId: "3" }))).status).toBe(503);
    release();
    expect((await Promise.all(first)).map((r) => r.status)).toEqual([200, 200]);
    expect((await post(h, "/approve", good({ callId: "4" }))).status).toBe(200);
  });

  it("defaults the pending limit to 8", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = await start(async () => {
      await gate;
      return "allowed-once";
    });
    const held = Array.from({ length: 8 }, (_, i) =>
      post(h, "/approve", good({ callId: `p${i}` })),
    );
    await new Promise((r) => setTimeout(r, 300));
    expect((await post(h, "/approve", good({ callId: "x" }))).status).toBe(503);
    release();
    await Promise.all(held);
  });

  it("answers 408 when the body is not finished in time", async () => {
    const h = await start(() => Promise.resolve("allowed-once"), undefined, {
      bodyTimeoutMs: 150,
    });
    const status = await new Promise<string>((resolve, reject) => {
      const sock = net.connect(Number(new URL(h.url).port), "127.0.0.1", () => {
        sock.write(
          `POST /approve HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${h.token}\r\nContent-Length: 500\r\n\r\n{"a":`,
        );
      });
      let data = "";
      sock.on("data", (d) => (data += d.toString()));
      sock.on("close", () => resolve(data.split("\r\n")[0] ?? ""));
      sock.on("error", reject);
    });
    expect(status).toContain("408");
  });

  it("answers 500 when onHello throws", async () => {
    const h = await start(
      () => Promise.resolve("rejected"),
      () => {
        throw new Error("boom");
      },
    );
    expect((await post(h, "/hello", { type: "hello" })).status).toBe(500);
  });
});
