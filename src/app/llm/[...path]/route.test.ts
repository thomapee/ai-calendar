// @vitest-environment node
import { count, eq } from "drizzle-orm";
import type { openDb } from "@/server/db/client";
import { getDb } from "@/server/db/client";
import { aiUsage } from "@/server/db/schema";
import { POST } from "./route";

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<{ openDb: typeof openDb }>();
  const db = actual.openDb(":memory:");
  return { ...actual, getDb: () => db };
});

const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) });
const post = (headers: Record<string, string>) =>
  POST(
    new Request("http://127.0.0.1:3000/llm/anthropic/v1/messages", {
      method: "POST",
      headers,
      body: "{}",
    }),
    ctx(["anthropic", "v1", "messages"]),
  );

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("/llm", () => {
  it("is 403 without PLANNER_PROXY_TOKEN, whatever the caller sends", async () => {
    vi.stubEnv("PLANNER_PROXY_TOKEN", "");
    expect((await post({ "x-api-key": "" })).status).toBe(403);
  });

  it("forwards with the real key and logs an agent usage row", async () => {
    vi.stubEnv("PLANNER_PROXY_TOKEN", "tok");
    vi.stubEnv("DEEPSEEK_API_KEY", "sk-real");
    vi.stubEnv("PLANNER_LLM_UPSTREAM", "http://127.0.0.1:9");
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        Response.json({ usage: { input_tokens: 5, output_tokens: 6 } }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await post({
      "x-api-key": "tok",
      "content-type": "application/json",
    });
    expect(res.status).toBe(200);
    await res.text();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:9/anthropic/v1/messages");
    expect(new Headers(init.headers).get("x-api-key")).toBe("sk-real");
    await vi.waitFor(() => {
      const rows = getDb()
        .select()
        .from(aiUsage)
        .where(eq(aiUsage.kind, "agent"))
        .all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        promptTokens: 5,
        outputTokens: 6,
        attempts: 1,
        error: null,
      });
    });
    expect(getDb().select({ n: count() }).from(aiUsage).get()?.n).toBe(1);
  });
});
