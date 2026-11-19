// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, type openDb } from "@/server/db/client";
import { createItem } from "@/server/planner/items";

const { revalidatePath, fetchSpy } = vi.hoisted(() => ({
  revalidatePath: vi.fn<(path: string) => void>(),
  fetchSpy: vi.fn<typeof fetch>(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<{ openDb: typeof openDb }>();
  const db = actual.openDb(":memory:");
  return { ...actual, getDb: () => db };
});

import { POST } from "./route";

const post = (id: string, headers: Record<string, string> = {}) =>
  POST(
    new Request(`http://localhost/api/items/${id}/split`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
    }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  fetchSpy.mockReset();
  revalidatePath.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("DEEPSEEK_API_KEY", "sk-test-key");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("POST /api/items/[id]/split", () => {
  it("stores the steps as a split draft and revalidates the planner", async () => {
    const itemId = createItem(getDb(), {
      kind: "assignment",
      title: "期中報告",
    });
    const steps = [
      { title: "找資料", minutes: 60 },
      { title: "寫初稿", minutes: 90 },
    ];
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ steps }) } }],
        }),
      ),
    );
    const response = await post(itemId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      data: { kind: string; itemId: string; payload: unknown };
    };
    expect(body.ok).toBe(true);
    expect(body.data.kind).toBe("split");
    expect(body.data.itemId).toBe(itemId);
    expect(body.data.payload).toEqual({ steps });
    expect(revalidatePath.mock.calls).toEqual([["/"]]);
  });

  it("rejects an empty id without calling the model", async () => {
    expect(await (await post("")).json()).toEqual({
      ok: false,
      code: "invalid_input",
      error: "輸入無效",
      retryable: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses an unknown item without calling the model", async () => {
    expect(await (await post("missing")).json()).toEqual({
      ok: false,
      code: "invalid_input",
      error: "找不到這個事項",
      retryable: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["a text/plain body", { "Content-Type": "text/plain" }],
    ["a cross-site fetch", { "Sec-Fetch-Site": "cross-site" }],
    ["a mismatched Origin", { Origin: "http://evil.example" }],
  ])("refuses %s with 403 before any work", async (_n, headers) => {
    const itemId = createItem(getDb(), { kind: "assignment", title: "報告" });
    const response = await post(itemId, headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      ok: false,
      code: "invalid_input",
      error: "輸入無效",
      retryable: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
