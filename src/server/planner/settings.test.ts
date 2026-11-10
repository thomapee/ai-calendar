// @vitest-environment node
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openDb } from "../db/client";
import {
  ackAgentNotice,
  getAgentNoticeAckAt,
  getSettings,
  updateSettings,
} from "./settings";
import { settingsInput } from "./validation";

describe("settings repository", () => {
  it("returns defaults with parsed study windows", () => {
    const s = getSettings(openDb(":memory:"));
    expect(s.semesterStart).toBeNull();
    expect(s.studyWindows["1"]).toEqual({ start: "08:00", end: "23:00" });
  });

  it("persists updates and bumps the revision once", () => {
    const db = openDb(":memory:");
    const input = settingsInput.parse({
      semesterStart: "2026-09-01",
      semesterEnd: "2027-01-10",
      studyWindows: { ...getSettings(db).studyWindows, "7": null },
    });
    updateSettings(db, input);
    const s = getSettings(db);
    expect(s.semesterEnd).toBe("2027-01-10");
    expect(s.studyWindows["7"]).toBeNull();
    const rev = db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    );
    expect(rev.value).toBe("1");
  });

  it("records the agent notice acknowledgement without bumping the revision", () => {
    const db = openDb(":memory:");
    expect(getAgentNoticeAckAt(db)).toBeNull();
    ackAgentNotice(db, Date.parse("2026-11-09T02:00:00Z"));
    expect(getAgentNoticeAckAt(db)).toBe("2026-11-09T02:00:00.000Z");
    const rev = db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    );
    expect(rev.value).toBe("0");
  });
});
