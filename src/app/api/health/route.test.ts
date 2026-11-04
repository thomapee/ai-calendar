import { GET } from "./route";

vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));

describe("GET /api/health", () => {
  it("reports ok", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });
});
