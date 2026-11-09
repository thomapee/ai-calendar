// @vitest-environment node
import { z } from "zod";
import { openDb } from "../db/client";
import { ChangeError } from "../previews/previews";
import { handleMcp, ToolError, type Tool } from "./protocol";

const db = openDb(":memory:");
const echo: Tool<{ n: number }> = {
  name: "echo",
  description: "Echo n.",
  input: z.object({ n: z.number({ error: "n 必須是數字" }) }),
  run: (_db, input) => ({ n: input.n }),
};
const boom = (error: unknown): Tool<unknown> => ({
  name: "boom",
  description: "Throws.",
  input: z.object({}),
  run() {
    throw error;
  },
});
const deps = (extra: Tool<unknown>[] = []) => ({
  db,
  tz: "Asia/Taipei",
  now: 0,
  tools: [echo as Tool<unknown>, ...extra],
});
const call = (name: string, args?: unknown, extra: Tool<unknown>[] = []) =>
  handleMcp(
    {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name, arguments: args },
    },
    deps(extra),
  ) as { id: number; result: Record<string, unknown> };

describe("handleMcp", () => {
  it("answers initialize, echoing the client's protocol version", () => {
    const res = handleMcp(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      },
      deps(),
    );
    expect(res).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "planner", version: "0.1.0" },
        instructions:
          "Reads and proposes changes to the student's weekly planner. Changes are only ever proposed; the student confirms them.",
      },
    });
  });

  it("defaults the protocol version", () => {
    const res = handleMcp({ id: 1, method: "initialize" }, deps()) as {
      result: { protocolVersion: string };
    };
    expect(res.result.protocolVersion).toBe("2025-06-18");
  });

  it("answers ping with an empty result", () => {
    expect(handleMcp({ id: 2, method: "ping" }, deps())).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: {},
    });
  });

  it("lists tools with a JSON schema", () => {
    const res = handleMcp({ id: 3, method: "tools/list" }, deps()) as {
      result: { tools: { name: string; inputSchema: { type: string } }[] };
    };
    expect(res.result.tools).toHaveLength(1);
    expect(res.result.tools[0]).toMatchObject({
      name: "echo",
      description: "Echo n.",
      inputSchema: { type: "object", required: ["n"] },
    });
  });

  it("rejects an unknown method with -32601", () => {
    expect(handleMcp({ id: 4, method: "nope" }, deps())).toMatchObject({
      id: 4,
      error: { code: -32601 },
    });
  });

  it("rejects a non-object and a batch with -32600", () => {
    for (const body of ["x", 5, null, [{ id: 1, method: "ping" }]]) {
      expect(handleMcp(body, deps())).toMatchObject({
        error: { code: -32600 },
      });
    }
  });

  it("answers an id that is not a string, number or null with id null", () => {
    for (const id of [{ a: 1 }, [1], true]) {
      expect(handleMcp({ id, method: "ping" }, deps())).toMatchObject({
        id: null,
        error: { code: -32600 },
      });
    }
    expect(handleMcp({ id: "abc", method: "ping" }, deps())).toMatchObject({
      id: "abc",
      result: {},
    });
  });

  it("returns null for a notification", () => {
    expect(
      handleMcp(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        deps(),
      ),
    ).toBeNull();
  });
});

describe("tools/call", () => {
  it("wraps a result as JSON text", () => {
    expect(call("echo", { n: 3 }).result).toEqual({
      content: [{ type: "text", text: '{"n":3}' }],
    });
  });

  it("reports an unknown tool as an isError result", () => {
    expect(call("ghost").result).toEqual({
      isError: true,
      content: [{ type: "text", text: "找不到這個工具" }],
    });
  });

  it("reports invalid arguments with the zod messages, each after its path", () => {
    expect(call("echo", { n: "x" }).result).toEqual({
      isError: true,
      content: [{ type: "text", text: "n：n 必須是數字" }],
    });
  });

  it("reports ToolError and ChangeError messages", () => {
    const tool = (e: unknown) => [boom(e)];
    expect(call("boom", {}, tool(new ToolError("沒有這門課"))).result).toEqual({
      isError: true,
      content: [{ type: "text", text: "沒有這門課" }],
    });
    expect(
      call("boom", {}, tool(new ChangeError(0, "找不到這個時段"))).result,
    ).toEqual({
      isError: true,
      content: [{ type: "text", text: "第 1 項變更：找不到這個時段" }],
    });
  });

  it("hides other errors and logs without the arguments", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = call("boom", { secret: "學生的作業" }, [
      boom(new Error("db exploded 學生的作業")),
    ]);
    expect(res.result).toEqual({
      isError: true,
      content: [{ type: "text", text: "工具執行失敗" }],
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("學生的作業");
    spy.mockRestore();
  });
});
