// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { revalidatePath, ackAgentNotice } = vi.hoisted(() => ({
  revalidatePath: vi.fn<(path: string) => void>(),
  ackAgentNotice: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/planner/settings", () => ({ ackAgentNotice }));

import { acknowledgeAgentNotice } from "./agent";

beforeEach(() => {
  revalidatePath.mockClear();
  ackAgentNotice.mockReset();
});

describe("acknowledgeAgentNotice", () => {
  it.each([undefined, null, false, "true", 1, {}, { acknowledged: true }])(
    "rejects %j",
    async (input) => {
      expect(await acknowledgeAgentNotice(input)).toEqual({
        ok: false,
        error: "輸入無效",
      });
      expect(ackAgentNotice).not.toHaveBeenCalled();
    },
  );

  it("records the acknowledgement and revalidates the agent tab", async () => {
    expect(await acknowledgeAgentNotice(true)).toEqual({
      ok: true,
      data: undefined,
    });
    expect(ackAgentNotice).toHaveBeenCalledWith({}, expect.any(Number));
    expect(revalidatePath).toHaveBeenCalledWith("/agent");
  });
});
