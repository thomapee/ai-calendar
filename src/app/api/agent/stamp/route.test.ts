import { getDb } from "@/server/db/client";
import { agentStamp } from "@/server/agent/stamp";
import { GET } from "./route";

vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/agent/stamp", () => ({ agentStamp: vi.fn() }));

describe("GET /api/agent/stamp", () => {
  it("returns the pending preview id and the stamp", async () => {
    vi.mocked(agentStamp).mockReturnValue({ previewId: "p1", stamp: "abc" });
    const response = await GET();
    expect(await response.json()).toEqual({ previewId: "p1", stamp: "abc" });
    expect(agentStamp).toHaveBeenCalledWith(
      vi.mocked(getDb).mock.results[0]?.value,
    );
  });
});
