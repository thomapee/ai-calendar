// @vitest-environment node
import { eq } from "drizzle-orm";
import { ulid } from "ulid";
import { describe, expect, it, vi } from "vitest";
import { openDb, type Db } from "../db/client";
import {
  blocks,
  calendarSources,
  importedEvents,
  items,
  meta,
} from "../db/schema";
import { updateItem } from "../planner/items";
import { sourceInput } from "../planner/validation";
import {
  addSource,
  applyIcs,
  deleteSource,
  listSources,
  refreshSource,
  refreshStaleSources,
  reuploadSource,
} from "./sources";

const TZ = "Asia/Taipei";
// 2026-11-05 12:00 Taipei
const NOW = Date.UTC(2026, 10, 5, 4, 0, 0);
const HOUR = 3_600_000;

const calendar = (...events: string[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//test//EN",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n");
const event = (uid: string, summary: string, start: string, end: string) =>
  [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    "DTSTAMP:20261101T000000Z",
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${summary}`,
    "END:VEVENT",
  ].join("\r\n");
const allDay = (uid: string, summary: string, date: string) =>
  [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    "DTSTAMP:20261101T000000Z",
    `DTSTART;VALUE=DATE:${date}`,
    `SUMMARY:${summary}`,
    "END:VEVENT",
  ].join("\r\n");

const revision = (db: Db) =>
  Number(
    db.select().from(meta).where(eq(meta.key, "calendar_revision")).get()
      ?.value,
  );
const respond = (text: string, init?: ResponseInit) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(text, init)));

const URL_ = "https://school.test/cal.ics";
const exam = event("e1", "期中考", "20261110T010000Z", "20261110T030000Z");
const hw = event("h1", "作業一", "20261120T020000Z", "20261120T030000Z");

async function urlSource(db: Db, role: "busy" | "deadlines", text: string) {
  const r = await addSource(
    db,
    { label: "學校", role, url: URL_ },
    TZ,
    NOW,
    respond(text),
  );
  if (!r.ok) throw new Error(r.error);
  return r.data.id;
}

describe("sourceInput", () => {
  const ok = { label: "學校", role: "busy", url: "webcal://x.test/a.ics" };
  const msg = (v: unknown) => {
    const r = sourceInput.safeParse(v);
    return r.success ? null : r.error.issues[0]?.message;
  };

  it("accepts a url or a file text", () => {
    expect(msg(ok)).toBeNull();
    expect(msg({ label: "a", role: "deadlines", fileText: "x" })).toBeNull();
  });

  it("rejects bad fields with Chinese messages", () => {
    expect(msg({ ...ok, label: "" })).toBe("名稱需為 1–40 個字");
    expect(msg({ ...ok, label: "x".repeat(41) })).toBe("名稱需為 1–40 個字");
    expect(msg({ ...ok, role: "other" })).toBe("類型不正確");
    expect(msg({ ...ok, url: "ftp://x.test/a" })).toBe("網址格式不正確");
    expect(msg({ ...ok, url: "not a url" })).toBe("網址格式不正確");
    expect(msg({ label: "a", role: "busy", fileText: "x".repeat(6e6) })).toBe(
      "檔案太大（上限 5 MB）",
    );
    expect(msg(null)).toBe("輸入無效");
  });

  it("requires exactly one of url and fileText", () => {
    expect(msg({ label: "a", role: "busy" })).toBeTruthy();
    expect(msg({ ...ok, fileText: "x" })).toBeTruthy();
  });
});

describe("busy sources", () => {
  it("imports events once and drops ones that disappear", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "busy", calendar(exam, hw));
    expect(db.select().from(importedEvents).all()).toHaveLength(2);

    const again = await refreshSource(
      db,
      id,
      TZ,
      NOW,
      respond(calendar(exam, hw)),
    );
    expect(again).toEqual({
      ok: true,
      data: { added: 0, updated: 0, removed: 0, warnings: [] },
    });
    expect(db.select().from(importedEvents).all()).toHaveLength(2);

    const gone = await refreshSource(db, id, TZ, NOW, respond(calendar(exam)));
    expect(gone).toMatchObject({ ok: true, data: { removed: 1 } });
    const rows = db.select().from(importedEvents).all();
    expect(rows.map((r) => r.title)).toEqual(["期中考"]);
    expect(rows[0]?.start).toBe("2026-11-10T01:00:00.000Z");
  });

  it("creates no items", async () => {
    const db = openDb(":memory:");
    await urlSource(db, "busy", calendar(exam));
    expect(db.select().from(items).all()).toHaveLength(0);
  });

  it("keeps the rows and the revision when a refresh changes nothing", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "busy", calendar(exam, hw));
    const ids = () =>
      db
        .select()
        .from(importedEvents)
        .all()
        .map((r) => r.id)
        .sort();
    const beforeIds = ids();
    const before = revision(db);
    const later = NOW + HOUR;
    const r = await refreshSource(
      db,
      id,
      TZ,
      later,
      respond(calendar(exam, hw)),
    );
    expect(r).toEqual({
      ok: true,
      data: { added: 0, updated: 0, removed: 0, warnings: [] },
    });
    expect(ids()).toEqual(beforeIds);
    expect(revision(db)).toBe(before);
    expect(listSources(db)[0]?.lastRefreshed).toBe(
      new Date(later).toISOString(),
    );
  });

  it("bumps the revision when a refresh changes an event", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "busy", calendar(exam));
    const before = revision(db);
    const moved = event("e1", "期中考", "20261110T020000Z", "20261110T040000Z");
    const r = await refreshSource(db, id, TZ, NOW, respond(calendar(moved)));
    expect(r).toMatchObject({ ok: true, data: { updated: 1 } });
    expect(revision(db)).toBe(before + 1);
    expect(db.select().from(importedEvents).all()[0]?.start).toBe(
      "2026-11-10T02:00:00.000Z",
    );
  });
});

describe("deadline sources", () => {
  it("creates one assignment item per event, however often it refreshes", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    await refreshSource(db, id, TZ, NOW, respond(calendar(hw)));
    const rows = db.select().from(items).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "assignment",
      origin: "ics",
      title: "作業一",
      due: "2026-11-20T03:00:00.000Z",
      sourceId: id,
      eventKey: "h1",
      sourceRemoved: false,
    });
  });

  it("puts all-day deadlines at 23:59 local on the day", async () => {
    const db = openDb(":memory:");
    await urlSource(
      db,
      "deadlines",
      calendar(allDay("d1", "報告", "20261120")),
    );
    expect(db.select().from(items).get()?.due).toBe("2026-11-20T15:59:00.000Z");
  });

  it("keeps edited fields, applies the others and warns about stranded blocks", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const item = db.select().from(items).get()!;
    db.update(items)
      .set({ title: "我的作業", editedFields: JSON.stringify(["title"]) })
      .where(eq(items.id, item.id))
      .run();
    db.insert(blocks)
      .values({
        id: ulid(),
        itemId: item.id,
        start: "2026-11-19T10:00:00.000Z",
        end: "2026-11-19T12:00:00.000Z",
      })
      .run();

    const earlier = calendar(
      event("h1", "作業一（改）", "20261118T020000Z", "20261118T040000Z"),
    );
    const r = await refreshSource(db, id, TZ, NOW, respond(earlier));
    expect(r).toMatchObject({
      ok: true,
      data: {
        updated: 1,
        warnings: [
          "「我的作業」的截止提前到 11/18（三）12:00，有已排時段在截止之後",
        ],
      },
    });
    expect(db.select().from(items).get()).toMatchObject({
      title: "我的作業",
      due: "2026-11-18T04:00:00.000Z",
    });
  });

  it("keeps a title edited through updateItem across a refresh but applies the new due", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const item = db.select().from(items).get()!;
    expect(updateItem(db, item.id, { title: "我的作業" }).ok).toBe(true);

    const changed = calendar(
      event("h1", "作業一（改）", "20261118T020000Z", "20261118T040000Z"),
    );
    await refreshSource(db, id, TZ, NOW, respond(changed));
    expect(db.select().from(items).get()).toMatchObject({
      title: "我的作業",
      due: "2026-11-18T04:00:00.000Z",
    });
  });

  it("keeps following the source due after only the notes were edited", async () => {
    const db = openDb(":memory:");
    const atSeconds = event(
      "h2",
      "作業二",
      "20261120T155959Z",
      "20261120T155959Z",
    );
    const id = await urlSource(db, "deadlines", calendar(atSeconds));
    const item = db.select().from(items).get()!;
    expect(item.due).toBe("2026-11-20T15:59:59.000Z");
    // ItemEdit sends only the fields the student changed.
    expect(updateItem(db, item.id, { notes: "先讀第三章" }).ok).toBe(true);

    const moved = calendar(
      event("h2", "作業二", "20261122T155959Z", "20261122T155959Z"),
    );
    await refreshSource(db, id, TZ, NOW, respond(moved));
    const after = db.select().from(items).get()!;
    expect(after.due).toBe("2026-11-22T15:59:59.000Z");
    expect(after.notes).toBe("先讀第三章");
    expect(JSON.parse(after.editedFields)).toEqual(["notes"]);
  });

  it("updates the same item when an override moves one recurring deadline", async () => {
    const db = openDb(":memory:");
    const weekly = [
      "BEGIN:VEVENT",
      "UID:w1",
      "DTSTAMP:20261101T000000Z",
      "DTSTART:20261116T155900Z",
      "RRULE:FREQ=WEEKLY;COUNT=2",
      "SUMMARY:週作業",
      "END:VEVENT",
    ].join("\r\n");
    const id = await urlSource(db, "deadlines", calendar(weekly));
    const before = db.select().from(items).all();
    expect(before.map((i) => i.due)).toEqual([
      "2026-11-16T15:59:00.000Z",
      "2026-11-23T15:59:00.000Z",
    ]);

    const moved = [
      "BEGIN:VEVENT",
      "UID:w1",
      "DTSTAMP:20261101T000000Z",
      "RECURRENCE-ID:20261123T155900Z",
      "DTSTART:20261125T155900Z",
      "SUMMARY:週作業",
      "END:VEVENT",
    ].join("\r\n");
    const r = await refreshSource(
      db,
      id,
      TZ,
      NOW,
      respond(calendar(weekly, moved)),
    );
    expect(r).toMatchObject({
      ok: true,
      data: { added: 0, updated: 1, removed: 0 },
    });
    const after = db.select().from(items).all();
    expect(after).toHaveLength(2);
    expect(after.find((i) => i.id === before[1]!.id)).toMatchObject({
      due: "2026-11-25T15:59:00.000Z",
      sourceRemoved: false,
    });
  });

  it("does not say the deadline moved earlier when it moved later", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const item = db.select().from(items).get()!;
    db.insert(blocks)
      .values({
        id: ulid(),
        itemId: item.id,
        start: "2026-11-21T10:00:00.000Z",
        end: "2026-11-21T12:00:00.000Z",
      })
      .run();
    const later = calendar(
      event("h1", "作業一", "20261122T020000Z", "20261122T040000Z"),
    );
    const r = await refreshSource(db, id, TZ, NOW, respond(later));
    expect(r).toMatchObject({ ok: true, data: { updated: 1, warnings: [] } });
  });

  it("does not warn when the planned blocks still fit", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const item = db.select().from(items).get()!;
    db.insert(blocks)
      .values({
        id: ulid(),
        itemId: item.id,
        start: "2026-11-10T02:00:00.000Z",
        end: "2026-11-10T03:00:00.000Z",
      })
      .run();
    const r = await refreshSource(
      db,
      id,
      TZ,
      NOW,
      respond(
        calendar(event("h1", "作業一", "20261118T020000Z", "20261118T040000Z")),
      ),
    );
    expect(r).toMatchObject({ ok: true, data: { warnings: [] } });
  });

  it("flags a vanished event as removed but keeps the item, and clears the flag when it returns", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const gone = await refreshSource(db, id, TZ, NOW, respond(calendar()));
    expect(gone).toMatchObject({ ok: true, data: { removed: 1 } });
    expect(db.select().from(items).get()?.sourceRemoved).toBe(true);

    const still = await refreshSource(db, id, TZ, NOW, respond(calendar()));
    expect(still).toMatchObject({ ok: true, data: { removed: 0 } });

    await refreshSource(db, id, TZ, NOW, respond(calendar(hw)));
    expect(db.select().from(items).get()?.sourceRemoved).toBe(false);
  });

  it("does not bump the revision for a refresh that changes nothing", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const before = revision(db);
    const later = NOW + HOUR;
    const r = await refreshSource(db, id, TZ, later, respond(calendar(hw)));
    expect(r).toEqual({
      ok: true,
      data: { added: 0, updated: 0, removed: 0, warnings: [] },
    });
    expect(revision(db)).toBe(before);
    expect(listSources(db)[0]?.lastRefreshed).toBe(
      new Date(later).toISOString(),
    );
  });

  it("bumps the revision when only the removed flag clears", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    await refreshSource(db, id, TZ, NOW, respond(calendar()));
    const before = revision(db);
    await refreshSource(db, id, TZ, NOW, respond(calendar(hw)));
    expect(db.select().from(items).get()?.sourceRemoved).toBe(false);
    expect(revision(db)).toBe(before + 1);
  });

  it("leaves items due before the import window alone", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    db.update(items).set({ due: "2026-10-01T00:00:00.000Z" }).run();
    await refreshSource(db, id, TZ, NOW, respond(calendar()));
    expect(db.select().from(items).get()?.sourceRemoved).toBe(false);
  });
});

describe("failed refreshes", () => {
  const cases: Array<[string, () => typeof fetch]> = [
    [
      "timeout",
      () =>
        vi.fn<typeof fetch>(() =>
          Promise.reject(new DOMException("t", "TimeoutError")),
        ),
    ],
    ["500", () => respond("no", { status: 500 })],
    ["html", () => respond("<html><body>Login</body></html>")],
  ];

  it.each(cases)("keeps data and the revision on %s", async (_n, impl) => {
    const db = openDb(":memory:");
    const busy = await urlSource(db, "busy", calendar(exam));
    const dl = await urlSource(db, "deadlines", calendar(hw));
    const before = revision(db);
    const events = db.select().from(importedEvents).all();
    const rows = db.select().from(items).all();

    for (const id of [busy, dl]) {
      const r = await refreshSource(db, id, TZ, NOW + HOUR, impl());
      expect(r.ok).toBe(false);
      const src = db
        .select()
        .from(calendarSources)
        .where(eq(calendarSources.id, id))
        .get();
      expect(src?.lastError).toBeTruthy();
      expect(src?.lastRefreshed).toBe(new Date(NOW).toISOString());
    }
    expect(revision(db)).toBe(before);
    expect(db.select().from(importedEvents).all()).toEqual(events);
    expect(db.select().from(items).all()).toEqual(rows);
  });

  it("clears lastError after a good refresh", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "busy", calendar(exam));
    await refreshSource(db, id, TZ, NOW, respond("x", { status: 503 }));
    await refreshSource(db, id, TZ, NOW + HOUR, respond(calendar(exam)));
    expect(listSources(db)[0]).toMatchObject({
      lastError: null,
      lastRefreshed: new Date(NOW + HOUR).toISOString(),
    });
  });
});

describe("addSource", () => {
  it("rolls back entirely when the first import fails", async () => {
    const db = openDb(":memory:");
    const before = revision(db);
    const r = await addSource(
      db,
      { label: "壞的", role: "busy", url: URL_ },
      TZ,
      NOW,
      respond("nope"),
    );
    expect(r).toEqual({ ok: false, error: "不是有效的外部行事曆檔案" });
    expect(listSources(db)).toHaveLength(0);
    expect(revision(db)).toBe(before);
  });

  it("imports a file with one revision bump", async () => {
    const db = openDb(":memory:");
    const before = revision(db);
    const r = await addSource(
      db,
      { label: "檔案", role: "busy", fileText: calendar(exam) },
      TZ,
      NOW,
    );
    expect(r).toMatchObject({ ok: true, data: { summary: { added: 1 } } });
    expect(revision(db)).toBe(before + 1);
    expect(listSources(db)[0]).toMatchObject({
      kind: "ics_file",
      url: null,
      lastError: null,
    });
  });

  it("fetches webcal as https but stores the url as given", async () => {
    const db = openDb(":memory:");
    const impl = respond(calendar(exam));
    await addSource(
      db,
      { label: "訂閱", role: "busy", url: "webcal://school.test/cal.ics" },
      TZ,
      NOW,
      impl,
    );
    expect(impl.mock.calls[0]?.[0]).toBe("https://school.test/cal.ics");
    expect(listSources(db)[0]?.url).toBe("webcal://school.test/cal.ics");
  });
});

describe("file sources", () => {
  it("cannot refresh but can be re-uploaded", async () => {
    const db = openDb(":memory:");
    const r = await addSource(
      db,
      { label: "檔案", role: "busy", fileText: calendar(exam) },
      TZ,
      NOW,
    );
    if (!r.ok) throw new Error(r.error);
    const id = r.data.id;
    expect(await refreshSource(db, id, TZ, NOW)).toEqual({
      ok: false,
      error: "檔案匯入的外部行事曆請重新上傳",
    });
    const up = reuploadSource(db, id, calendar(hw), TZ, NOW);
    expect(up).toMatchObject({ ok: true, data: { added: 1, removed: 1 } });
    expect(reuploadSource(db, id, "garbage", TZ, NOW)).toEqual({
      ok: false,
      error: "不是有效的外部行事曆檔案",
    });
    expect(listSources(db)[0]?.lastError).toBe("不是有效的外部行事曆檔案");
    expect(db.select().from(importedEvents).all()).toHaveLength(1);
  });

  it("refuses to re-upload a file into a url source", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "busy", calendar(exam));
    expect(reuploadSource(db, id, calendar(hw), TZ, NOW)).toEqual({
      ok: false,
      error: "網址匯入的外部行事曆請使用「立即更新」",
    });
    expect(db.select().from(importedEvents).all()).toHaveLength(1);
  });

  it("reports an unknown source", async () => {
    const db = openDb(":memory:");
    expect(await refreshSource(db, "nope", TZ, NOW)).toEqual({
      ok: false,
      error: "找不到這個外部行事曆",
    });
    expect(reuploadSource(db, "nope", calendar(), TZ, NOW).ok).toBe(false);
  });

  it.each(["busy", "deadlines"] as const)(
    "reports not found when a %s source is deleted while its refresh is fetching",
    async (role) => {
      const db = openDb(":memory:");
      const id = await urlSource(db, role, calendar(exam));
      const before = revision(db);
      const deletedMeanwhile = vi.fn<typeof fetch>(() => {
        deleteSource(db, id);
        return Promise.resolve(new Response(calendar(exam, hw)));
      });
      expect(await refreshSource(db, id, TZ, NOW, deletedMeanwhile)).toEqual({
        ok: false,
        error: "找不到這個外部行事曆",
      });
      // Only the delete bumped it.
      expect(revision(db)).toBe(before + 1);
      expect(db.select().from(importedEvents).all()).toHaveLength(0);
    },
  );
});

describe("applyIcs", () => {
  it("bumps the revision once for a change", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw, exam));
    const before = revision(db);
    applyIcs(db, id, calendar(hw), TZ, NOW);
    expect(revision(db)).toBe(before + 1);
  });
});

describe("refreshStaleSources", () => {
  it("refreshes only url sources never refreshed or older than 6 h", async () => {
    const db = openDb(":memory:");
    const fresh = await urlSource(db, "busy", calendar(exam));
    const old = await urlSource(db, "busy", calendar(exam));
    db.update(calendarSources)
      .set({ lastRefreshed: new Date(NOW - 7 * HOUR).toISOString() })
      .where(eq(calendarSources.id, old))
      .run();
    const never = await urlSource(db, "busy", calendar(exam));
    db.update(calendarSources)
      .set({ lastRefreshed: null })
      .where(eq(calendarSources.id, never))
      .run();
    await addSource(
      db,
      { label: "檔", role: "busy", fileText: calendar(exam) },
      TZ,
      NOW,
    );
    const impl = respond(calendar(exam));
    const n = await refreshStaleSources(db, TZ, NOW, impl);
    expect(n).toBe(2);
    expect(impl).toHaveBeenCalledTimes(2);
    const stamps = Object.fromEntries(
      listSources(db).map((s) => [s.id, s.lastRefreshed]),
    );
    expect(stamps[fresh]).toBe(new Date(NOW).toISOString());
    expect(stamps[old]).toBe(new Date(NOW).toISOString());
  });
});

describe("refreshStaleSources failures", () => {
  it("keeps refreshing the others when one source throws", async () => {
    const db = openDb(":memory:");
    const a = await urlSource(db, "busy", calendar(exam));
    const b = await urlSource(db, "busy", calendar(exam));
    db.update(calendarSources).set({ lastRefreshed: null }).run();
    const real = db.transaction.bind(db);
    const spy = vi
      .spyOn(db, "transaction")
      .mockImplementationOnce(() => {
        throw new Error("disk is on fire");
      })
      .mockImplementation(real);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const n = await refreshStaleSources(db, TZ, NOW, respond(calendar(exam)));
    spy.mockRestore();
    log.mockRestore();
    expect(n).toBe(1);
    const stamps = Object.fromEntries(
      listSources(db).map((s) => [s.id, s.lastRefreshed]),
    );
    expect([stamps[a], stamps[b]].filter((v) => v !== null)).toHaveLength(1);
  });
});

describe("deleteSource", () => {
  it("removes events and detaches items", async () => {
    const db = openDb(":memory:");
    const id = await urlSource(db, "deadlines", calendar(hw));
    const busy = await urlSource(db, "busy", calendar(exam));
    expect(deleteSource(db, id)).toEqual({ ok: true, data: undefined });
    expect(deleteSource(db, busy).ok).toBe(true);
    expect(db.select().from(importedEvents).all()).toHaveLength(0);
    expect(db.select().from(items).get()).toMatchObject({
      title: "作業一",
      sourceId: null,
    });
    expect(deleteSource(db, id)).toEqual({
      ok: false,
      error: "找不到這個外部行事曆",
    });
  });
});
