import { afterEach, describe, expect, it, vi } from "vitest";
import { postCapture, postSplit } from "./ai-client";

const UNAVAILABLE = {
  ok: false,
  code: "unavailable",
  error: "儲存失敗，請重新整理後再試",
  retryable: true,
};

afterEach(() => vi.unstubAllGlobals());

describe("ai-client", () => {
  it("posts the capture request as JSON and returns the outcome", async () => {
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ ok: true, data: null })),
    );
    vi.stubGlobal("fetch", fetchSpy);
    expect(await postCapture({ text: "週五交報告" })).toEqual({
      ok: true,
      data: null,
    });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("/api/capture");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ text: "週五交報告" }));
  });

  it("posts a split to the item's route, its id encoded", async () => {
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ ok: true, data: null })),
    );
    vi.stubGlobal("fetch", fetchSpy);
    await postSplit("a/b");
    expect(fetchSpy.mock.calls[0]![0]).toBe("/api/items/a%2Fb/split");
    expect(fetchSpy.mock.calls[0]![1]?.method).toBe("POST");
  });

  it("passes an AI failure through", async () => {
    const failure = {
      ok: false,
      code: "no_key",
      error: "尚未設定 DeepSeek API 金鑰",
      retryable: false,
    };
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json(failure)));
    expect(await postSplit("i1")).toEqual(failure);
  });

  it("turns a server error or a network failure into a retryable failure", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response("<html>", { status: 500 })),
    );
    expect(await postCapture({ text: "x" })).toEqual(UNAVAILABLE);
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    expect(await postCapture({ text: "x" })).toEqual(UNAVAILABLE);
  });
});
