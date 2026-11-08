import { getDb } from "@/server/db/client";
import { currentPreview } from "@/server/previews/previews";
import { GET } from "./route";

vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/previews/previews", () => ({ currentPreview: vi.fn() }));

describe("GET /api/previews/current", () => {
  it("returns the pending preview id", async () => {
    vi.mocked(currentPreview).mockReturnValue({ id: "p1" } as never);
    const response = await GET();
    expect(await response.json()).toEqual({ id: "p1" });
    expect(getDb).toHaveBeenCalled();
  });

  it("returns null when nothing is pending", async () => {
    vi.mocked(currentPreview).mockReturnValue(null);
    expect(await (await GET()).json()).toEqual({ id: null });
  });
});
