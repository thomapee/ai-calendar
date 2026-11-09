// @vitest-environment node
import { getDb, type openDb } from "@/server/db/client";
import { createDraft, markDraft } from "@/server/planner/drafts";
import { GET } from "./route";

vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<{ openDb: typeof openDb }>();
  const db = actual.openDb(":memory:");
  return { ...actual, getDb: () => db };
});

const NOW = Date.parse("2026-11-05T00:00:00.000Z");

const get = (id: string) =>
  GET(new Request(`http://localhost/api/drafts/${id}/source`), {
    params: Promise.resolve({ id }),
  });

function draft(source: Parameters<typeof createDraft>[1]["source"]) {
  return createDraft(
    getDb(),
    { kind: "item", payload: { items: [] }, source },
    NOW,
  );
}

describe("GET /api/drafts/[id]/source", () => {
  it("serves a pending draft's image with its media type", async () => {
    const d = draft({ image: { mediaType: "image/jpeg", base64: "AQID" } });
    const response = await get(d.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("is 404 for a text source", async () => {
    const d = draft({ text: "下週三交作業" });
    expect((await get(d.id)).status).toBe(404);
  });

  it("is 404 for a draft the agent made", async () => {
    expect((await get(draft({ agent: true }).id)).status).toBe(404);
  });

  it("is 404 for a draft with no source", async () => {
    expect((await get(draft(null).id)).status).toBe(404);
  });

  it("is 404 for a missing draft or an empty id", async () => {
    expect((await get("missing")).status).toBe(404);
    expect((await get("")).status).toBe(404);
  });

  it("is 404 for a pending timetable draft", async () => {
    const d = createDraft(
      getDb(),
      {
        kind: "timetable",
        payload: { sessions: [] },
        source: { image: { mediaType: "image/png", base64: "AQID" } },
      },
      NOW,
    );
    expect((await get(d.id)).status).toBe(404);
  });

  it("is 404 once the draft is no longer pending", async () => {
    const d = draft({ image: { mediaType: "image/png", base64: "AQID" } });
    getDb().transaction((tx) => markDraft(tx, d.id, "discarded"));
    expect((await get(d.id)).status).toBe(404);
  });
});
