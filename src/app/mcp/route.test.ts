// @vitest-environment node
import type { openDb } from "@/server/db/client";
import { DELETE, GET, POST } from "./route";

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<{ openDb: typeof openDb }>();
  const db = actual.openDb(":memory:");
  return { ...actual, getDb: () => db };
});

const URL = "http://127.0.0.1:3000/mcp";
const ping = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
const post = (headers: Record<string, string>, body = ping) =>
  POST(new Request(URL, { method: "POST", headers, body }));
const auth = { authorization: "Bearer test-token" };

afterEach(() => vi.unstubAllEnvs());

describe("/mcp", () => {
  it("does not exist without PLANNER_MCP_TOKEN", async () => {
    vi.stubEnv("PLANNER_MCP_TOKEN", "");
    expect((await post(auth)).status).toBe(404);
  });

  describe("with a token", () => {
    beforeEach(() => vi.stubEnv("PLANNER_MCP_TOKEN", "test-token"));

    it("refuses a missing or wrong bearer, whatever its length", async () => {
      expect((await post({})).status).toBe(401);
      expect((await post({ authorization: "Bearer nope" })).status).toBe(401);
      expect(
        (await post({ authorization: "Bearer test-token-longer" })).status,
      ).toBe(401);
      expect((await post({ authorization: "test-token" })).status).toBe(401);
    });

    it("answers JSON-RPC with the right bearer", async () => {
      const res = await post(auth);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    });

    it("calls get_today", async () => {
      const res = await post(
        auth,
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "get_today", arguments: {} },
        }),
      );
      const json = (await res.json()) as {
        result: { content: { text: string }[] };
      };
      expect(JSON.parse(json.result.content[0]!.text)).toHaveProperty("date");
    });

    it("answers a notification with 202", async () => {
      const res = await post(
        auth,
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      );
      expect(res.status).toBe(202);
    });

    it("answers invalid JSON with -32700", async () => {
      const res = await post(auth, "{nope");
      expect(await res.json()).toMatchObject({ error: { code: -32700 } });
    });

    it("refuses a body over 256 KB", async () => {
      const res = await post(auth, "x".repeat(256 * 1024 + 1));
      expect(res.status).toBe(413);
    });

    it("answers GET with 405 and DELETE with 200", async () => {
      const get = await GET(new Request(URL, { headers: auth }));
      expect(get.status).toBe(405);
      expect(get.headers.get("Allow")).toBe("POST");
      const del = await DELETE(
        new Request(URL, { method: "DELETE", headers: auth }),
      );
      expect(del.status).toBe(200);
    });
  });
});
