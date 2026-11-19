// @vitest-environment node
import type { openDb } from "@/server/db/client";
import { GET } from "./route";

vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<{ openDb: typeof openDb }>();
  const db = actual.openDb(":memory:");
  return { ...actual, getDb: () => db };
});

describe("GET /api/export", () => {
  it("serves the calendar as a download", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/calendar; charset=utf-8",
    );
    expect(response.headers.get("Content-Disposition")).toBe(
      `attachment; filename="ai-calendar.ics"; filename*=UTF-8''AI%E6%97%A5%E6%9B%86.ics`,
    );
    expect(await response.text()).toMatch(/^BEGIN:VCALENDAR\r\n/);
  });
});
