// @vitest-environment node
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { AcpConnection, AcpError, methodNotFound } from "./acp";

/** A fake agent: `toClient` is the agent's stdout, `fromClient` collects what the client wrote. */
function pair(
  onRequest: (method: string, params: unknown) => Promise<unknown> = (m) =>
    Promise.reject(methodNotFound(m)),
) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const written: unknown[] = [];
  let buf = "";
  stdin.setEncoding("utf8");
  stdin.on("data", (d: string) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      written.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  const notifications: Array<{ method: string; params: unknown }> = [];
  const conn = new AcpConnection(
    { stdin, stdout },
    {
      onRequest,
      onNotification: (method, params) =>
        notifications.push({ method, params }),
    },
  );
  const send = (msg: unknown) => stdout.write(JSON.stringify(msg) + "\n");
  return { conn, stdout, written, notifications, send };
}

describe("AcpConnection", () => {
  it("pairs responses with requests by id", async () => {
    const { conn, written, send } = pair();
    const a = conn.request("initialize", { protocolVersion: 1 });
    const b = conn.request("authenticate", {});
    await vi.waitFor(() => expect(written).toHaveLength(2));
    const [ra, rb] = written as Array<{ id: number; method: string }>;
    expect(ra).toMatchObject({ jsonrpc: "2.0", method: "initialize" });
    send({ jsonrpc: "2.0", id: rb!.id, result: { b: true } });
    send({ jsonrpc: "2.0", id: ra!.id, result: { a: true } });
    await expect(a).resolves.toEqual({ a: true });
    await expect(b).resolves.toEqual({ b: true });
  });

  it("rejects a request with the agent's error code and message", async () => {
    const { conn, written, send } = pair();
    const p = conn.request("session/prompt", {});
    await vi.waitFor(() => expect(written).toHaveLength(1));
    send({
      jsonrpc: "2.0",
      id: (written[0] as { id: number }).id,
      error: { code: 400, message: "PLANNER_BAD_KEY" },
    });
    const error = await p.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AcpError);
    expect(error).toMatchObject({ code: 400, message: "PLANNER_BAD_KEY" });
  });

  it("times out a request", async () => {
    const { conn } = pair();
    await expect(conn.request("x", {}, 10)).rejects.toThrow(/timed out/);
  });

  it("answers an agent request through onRequest, including id 0", async () => {
    const { written, send } = pair((method, params) =>
      Promise.resolve({ method, params }),
    );
    send({
      jsonrpc: "2.0",
      id: 0,
      method: "session/request_permission",
      params: { x: 1 },
    });
    await vi.waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toEqual({
      jsonrpc: "2.0",
      id: 0,
      result: { method: "session/request_permission", params: { x: 1 } },
    });
  });

  it("answers an unknown agent request with -32601", async () => {
    const { written, send } = pair();
    send({ jsonrpc: "2.0", id: 7, method: "fs/read_text_file", params: {} });
    await vi.waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toMatchObject({ id: 7, error: { code: -32601 } });
  });

  it("answers a failing handler with -32603 and no detail", async () => {
    const { written, send } = pair(() => Promise.reject(new Error("secret")));
    send({ jsonrpc: "2.0", id: 3, method: "x", params: {} });
    await vi.waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toMatchObject({ id: 3, error: { code: -32603 } });
    expect(JSON.stringify(written[0])).not.toContain("secret");
  });

  it("delivers notifications", async () => {
    const { notifications, send } = pair();
    send({ jsonrpc: "2.0", method: "session/update", params: { a: 1 } });
    await vi.waitFor(() =>
      expect(notifications).toEqual([
        { method: "session/update", params: { a: 1 } },
      ]),
    );
  });

  it("writes notifications without an id", async () => {
    const { conn, written } = pair();
    conn.notify("session/cancel", { sessionId: "s" });
    await vi.waitFor(() =>
      expect(written).toEqual([
        {
          jsonrpc: "2.0",
          method: "session/cancel",
          params: { sessionId: "s" },
        },
      ]),
    );
  });

  it("rejects pending requests when the child exits", async () => {
    const { conn, stdout } = pair();
    const p = conn.request("session/prompt", {});
    stdout.end();
    await expect(p).rejects.toThrow(/closed/);
    await expect(conn.request("again", {})).rejects.toThrow(/closed/);
  });

  it("close(reason) rejects pending requests with the reason", async () => {
    const { conn } = pair();
    const p = conn.request("session/prompt", {});
    conn.close("exited (code 1)");
    await expect(p).rejects.toThrow("exited (code 1)");
  });

  it("skips a non-JSON line and keeps reading", async () => {
    const { notifications, stdout, send } = pair();
    stdout.write("Loaded cached credentials.\n");
    stdout.write("{not json\n");
    send({ jsonrpc: "2.0", method: "session/update", params: { ok: true } });
    await vi.waitFor(() => expect(notifications).toHaveLength(1));
  });

  it("reassembles frames split across chunks and CRLF", async () => {
    const { notifications, stdout } = pair();
    const line = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: { text: "中文輸出測試" },
      }) + "\r\n",
    );
    // Split inside a multi-byte character.
    const cut = line.indexOf(Buffer.from("文")) + 1;
    stdout.write(line.subarray(0, cut));
    stdout.write(line.subarray(cut));
    await vi.waitFor(() =>
      expect(notifications).toEqual([
        { method: "session/update", params: { text: "中文輸出測試" } },
      ]),
    );
  });

  it("drops a line over 4 MiB and keeps reading", async () => {
    const { notifications, stdout, send } = pair();
    stdout.write("x".repeat(3 * 1024 * 1024));
    stdout.write("y".repeat(2 * 1024 * 1024) + "\n");
    send({ jsonrpc: "2.0", method: "after", params: {} });
    await vi.waitFor(() =>
      expect(notifications).toEqual([{ method: "after", params: {} }]),
    );
  });
});
