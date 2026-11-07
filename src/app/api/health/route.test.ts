import { getDb, MigrationError } from "@/server/db/client";
import { GET } from "./route";

vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@/server/db/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getDb: vi.fn(),
}));

describe("GET /api/health", () => {
  it("reports ok", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("reports a failed migration as 503 with both paths", async () => {
    vi.mocked(getDb).mockImplementationOnce(() => {
      throw new MigrationError("boom", "C:/db/planner.db", "C:/db/bak");
    });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "migration_failed",
      dbPath: "C:/db/planner.db",
      backupPath: "C:/db/bak",
      message: "boom",
    });
  });
});
