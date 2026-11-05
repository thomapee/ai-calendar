// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { revalidatePath, fetchSpy } = vi.hoisted(() => ({
  revalidatePath: vi.fn<(path: string) => void>(),
  fetchSpy: vi.fn<typeof fetch>(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));

import { captureAction } from "./capture";

const fail = (error: string) => ({
  ok: false,
  code: "invalid_input",
  error,
  retryable: false,
});

describe("captureAction validation", () => {
  beforeEach(() => {
    fetchSpy.mockReset();
    revalidatePath.mockClear();
    vi.stubGlobal("fetch", fetchSpy);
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
    expect(await captureAction(input)).toEqual(fail(message));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
