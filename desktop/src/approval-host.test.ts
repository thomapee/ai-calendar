// @vitest-environment node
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
  ask: (r: ApprovalRequest) => Promise<ApprovalOutcome>,
  onHello = () => {},
) {
  host = await startApprovalHost({ ask, onHello });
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
    expect((await post(h, "/hello", { type: "x" })).status).toBe(400);
    expect((await post(h, "/hello", { type: "hello" }, "bad")).status).toBe(
      401,
    );
    expect(onHello).toHaveBeenCalledTimes(1);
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
});
