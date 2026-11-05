// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { revalidatePath, refreshStaleSources } = vi.hoisted(() => ({
  revalidatePath: vi.fn<(path: string) => void>(),
  refreshStaleSources: vi.fn<() => Promise<number>>(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/ics/sources", () => ({
  addSource: vi.fn(),
  deleteSource: vi.fn(),
  refreshSource: vi.fn(),
  refreshStaleSources,
  reuploadSource: vi.fn(),
}));

import { refreshStaleSourcesAction } from "./calendar";

describe("refreshStaleSourcesAction", () => {
  beforeEach(() => {
    revalidatePath.mockClear();
    refreshStaleSources.mockReset();
  });

  it("does not revalidate when nothing refreshed", async () => {
    refreshStaleSources.mockResolvedValue(0);
    expect(await refreshStaleSourcesAction()).toEqual({
      ok: true,
      data: { refreshed: 0 },
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("revalidates the planner and settings when sources refreshed", async () => {
    refreshStaleSources.mockResolvedValue(2);
    expect(await refreshStaleSourcesAction()).toEqual({
      ok: true,
      data: { refreshed: 2 },
    });
    expect(revalidatePath.mock.calls.map((c) => c[0])).toEqual([
      "/",
      "/settings",
    ]);
  });
});
