// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { openDb } from "@/server/db/client";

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

const post = (body: string, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost/api/capture", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    }),
  );

const fail = (error: string) => ({
  ok: false,
  code: "invalid_input",
  error,
  retryable: false,
});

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

describe("POST /api/capture", () => {
  it("captures text into a pending item draft and revalidates both pages", async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [{ kind: "assignment", title: "交報告", due: null }],
                }),
              },
            },
          ],
        }),
      ),
    );
    const response = await post(JSON.stringify({ text: "週五交報告" }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      data: { kind: string; status: string; payload: { items: unknown[] } };
    };
    expect(body.ok).toBe(true);
    expect(body.data.kind).toBe("item");
    expect(body.data.status).toBe("pending");
    expect(body.data.payload.items).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(revalidatePath.mock.calls).toEqual([["/"], ["/settings"]]);
  });

  it("returns an AI failure as its outcome", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const response = await post(JSON.stringify({ text: "週五交報告" }));
    expect(await response.json()).toEqual({
      ok: false,
      code: "no_key",
      error: "尚未設定 DeepSeek API 金鑰",
      retryable: false,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  const png = (bytes: number) => ({
    image: {
      mediaType: "image/png",
      base64: "A".repeat(Math.ceil((bytes * 4) / 3)),
    },
  });

  it.each([
    [
      "a GIF",
      { image: { mediaType: "image/gif", base64: "AAAA" } },
      "只支援 PNG、JPEG、WebP 圖片",
    ],
    ["a 4.5 MB PNG", png(4.5 * 1024 * 1024), "圖片太大（上限 4 MB）"],
    ["whitespace-only text", { text: "  \n " }, "請貼上文字或圖片"],
    ["empty input", {}, "請貼上文字或圖片"],
    [
      "5001 characters",
      { text: "字".repeat(5001) },
      "文字太長（上限 5000 字）",
    ],
  ])("rejects %s without calling the model", async (_n, input, message) => {
    const response = await post(JSON.stringify(input));
    expect(await response.json()).toEqual(fail(message));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects a body that is not JSON without calling the model", async () => {
    expect(await (await post("not json")).json()).toEqual(
      fail("請貼上文字或圖片"),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["a text/plain body", { "Content-Type": "text/plain" }],
    ["a cross-site fetch", { "Sec-Fetch-Site": "cross-site" }],
    ["a same-site fetch", { "Sec-Fetch-Site": "same-site" }],
    ["a mismatched Origin", { Origin: "http://evil.example" }],
  ])("refuses %s with 403 before any work", async (_n, headers) => {
    const response = await post(
      JSON.stringify({ text: "週五交報告" }),
      headers,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(fail("輸入無效"));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("accepts a same-origin request", async () => {
    const response = await post(JSON.stringify({ text: "  " }), {
      "Sec-Fetch-Site": "same-origin",
      Origin: "http://localhost",
      Host: "localhost",
    });
    expect(response.status).toBe(200);
  });
});
