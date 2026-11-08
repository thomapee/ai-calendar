// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { revalidatePath, applyPreview, cancelPreview } = vi.hoisted(() => ({
  revalidatePath: vi.fn<(path: string) => void>(),
  applyPreview: vi.fn(),
  cancelPreview: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/previews/previews", () => ({ applyPreview, cancelPreview }));

import { applyPreviewAction, cancelPreviewAction } from "./previews";

beforeEach(() => {
  revalidatePath.mockClear();
  applyPreview.mockReset();
  cancelPreview.mockReset();
});

describe("applyPreviewAction", () => {
  it.each([
    undefined,
    {},
    { previewId: "", acknowledged: null },
    { previewId: "p1" },
    { previewId: "p1", acknowledged: 5 },
    { previewId: "p1", acknowledged: "x".repeat(65) },
  ])("rejects invalid input %j", async (input) => {
    expect(await applyPreviewAction(input)).toEqual({
      ok: false,
      error: "輸入無效",
    });
    expect(applyPreview).not.toHaveBeenCalled();
  });

  it("applies with the token and revalidates on success", async () => {
    applyPreview.mockReturnValue({ ok: true });
    const result = await applyPreviewAction({
      previewId: "p1",
      acknowledged: "abc",
    });
    expect(result).toEqual({ ok: true });
    expect(applyPreview).toHaveBeenCalledWith(
      {},
      { previewId: "p1", acknowledged: "abc" },
      expect.any(String),
      expect.any(Number),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });

  it("passes a needs-ack reply through without revalidating", async () => {
    const reply = {
      ok: false,
      error: "這份變更有衝突，請確認後再套用",
      conflicts: [],
      needsAck: "t",
    };
    applyPreview.mockReturnValue(reply);
    expect(
      await applyPreviewAction({ previewId: "p1", acknowledged: null }),
    ).toEqual(reply);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("cancelPreviewAction", () => {
  it("rejects invalid input", async () => {
    expect(await cancelPreviewAction(42)).toEqual({
      ok: false,
      error: "輸入無效",
    });
    expect(cancelPreview).not.toHaveBeenCalled();
  });

  it("cancels and revalidates", async () => {
    cancelPreview.mockReturnValue({ ok: true, data: undefined });
    expect(await cancelPreviewAction("p1")).toEqual({
      ok: true,
      data: undefined,
    });
    expect(cancelPreview).toHaveBeenCalledWith({}, "p1", expect.any(Number));
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });
});
