import { describe, expect, it } from "vitest";
import {
  blockInput,
  blockStatusInput,
  classSkipInput,
  closeCheckinInput,
  commitmentInput,
  courseInput,
  itemInput,
  itemPatchInput,
  sessionInput,
  settingsInput,
} from "./validation";

const windows = Object.fromEntries(
  ["1", "2", "3", "4", "5", "6", "7"].map((d) => [
    d,
    { start: "08:00", end: "22:00" },
  ]),
);
const base = { semesterStart: "2026-09-01", semesterEnd: "2027-01-10" };

function firstMessage(r: {
  success: boolean;
  error?: { issues: { message: string }[] };
}) {
  return r.error?.issues[0]?.message;
}

describe("validation", () => {
  it("rejects a session whose end is not after its start", () => {
    const r = sessionInput.safeParse({
      courseId: "c",
      weekday: 1,
      startTime: "10:00",
      endTime: "10:00",
    });
    expect(r.success).toBe(false);
    expect(firstMessage(r)).toBe("結束時間必須晚於開始時間");
  });

  it("rejects a commitment whose end is not after its start", () => {
    const r = commitmentInput.safeParse({
      title: "打工",
      kind: "job",
      weekday: 2,
      startTime: "18:00",
      endTime: "17:00",
    });
    expect(firstMessage(r)).toBe("結束時間必須晚於開始時間");
  });

  it("accepts valid input and rejects bad colors and weekdays", () => {
    expect(
      courseInput.safeParse({ name: "微積分", color: "#aabbcc" }).success,
    ).toBe(true);
    expect(
      courseInput.safeParse({ name: "微積分", color: "red" }).success,
    ).toBe(false);
    expect(
      sessionInput.safeParse({
        courseId: "c",
        weekday: 8,
        startTime: "08:10",
        endTime: "09:00",
      }).success,
    ).toBe(false);
  });

  it("rejects a semester ending before it starts", () => {
    const r = settingsInput.safeParse({
      semesterStart: "2026-09-01",
      semesterEnd: "2026-08-01",
      studyWindows: windows,
    });
    expect(firstMessage(r)).toBe("學期結束日必須晚於開始日");
  });

  it("validates study windows", () => {
    const ok = settingsInput.safeParse({
      ...base,
      studyWindows: { ...windows, "7": null },
    });
    const reversed = settingsInput.safeParse({
      ...base,
      studyWindows: { ...windows, "3": { start: "22:00", end: "08:00" } },
    });
    const missingDays = settingsInput.safeParse({
      ...base,
      studyWindows: { "1": null },
    });
    expect(ok.success).toBe(true);
    expect(reversed.success).toBe(false);
    expect(missingDays.success).toBe(false);
  });

  it("rejects impossible calendar dates", () => {
    const r = settingsInput.safeParse({
      semesterStart: "2026-02-31",
      semesterEnd: "2027-01-10",
      studyWindows: windows,
    });
    expect(r.success).toBe(false);
    expect(firstMessage(r)).toBe("日期格式不正確");
  });

  it("reports an invalid weekday in Traditional Chinese", () => {
    const r = sessionInput.safeParse({
      courseId: "c",
      weekday: "x",
      startTime: "08:10",
      endTime: "09:00",
    });
    expect(firstMessage(r)).toBe("星期不正確");
  });

  it.each(["2026-02-31", "2026-13-01", "2026-01-32", "2026-00-10", ""])(
    "rejects the invalid date %j without throwing",
    (bad) => {
      const r = settingsInput.safeParse({
        semesterStart: bad,
        semesterEnd: "2027-01-10",
        studyWindows: windows,
      });
      expect(r.success).toBe(false);
      expect(firstMessage(r)).toBe("日期格式不正確");
    },
  );

  it("reports non-object input in Traditional Chinese", () => {
    for (const schema of [
      courseInput,
      sessionInput,
      commitmentInput,
      settingsInput,
    ]) {
      expect(firstMessage(schema.safeParse(null))).toBe("輸入無效");
    }
  });
});

describe("instant and status schemas", () => {
  const block = { itemId: "i", end: "2026-11-04T10:00:00Z", confirmed: false };

  it("accepts instants with an explicit offset", () => {
    for (const start of [
      "2026-11-17T11:30:00.000Z",
      "2026-11-04T09:00:00+08:00",
    ]) {
      expect(blockInput.safeParse({ ...block, start }).success).toBe(true);
    }
  });

  it("rejects instants without an offset or not real", () => {
    for (const start of ["2026-11-04T10:00", "2026", "2026-13-45T10:00:00Z"]) {
      const r = blockInput.safeParse({ ...block, start });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toBe("時間格式不正確");
    }
    expect(
      itemInput.safeParse({ kind: "other", title: "x", due: "2026-11-04" })
        .success,
    ).toBe(false);
  });

  it("rejects an empty item patch", () => {
    const r = itemPatchInput.safeParse({ id: "i", patch: {} });
    expect(r.error?.issues[0]?.message).toBe("沒有要更新的內容");
    expect(
      itemPatchInput.safeParse({ id: "i", patch: { title: "x" } }).success,
    ).toBe(true);
  });

  it("accepts null to clear due, notes, courseId and estimateMinutes", () => {
    const r = itemPatchInput.safeParse({
      id: "i",
      patch: { due: null, notes: null, courseId: null, estimateMinutes: null },
    });
    expect(r.success).toBe(true);
  });

  it.each(["title", "kind"])("rejects null for %s without throwing", (key) => {
    const r = itemPatchInput.safeParse({ id: "i", patch: { [key]: null } });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBeTruthy();
  });

  it("does not allow setting a block back to planned", () => {
    const r = blockStatusInput.safeParse({ id: "b", status: "planned" });
    expect(r.error?.issues[0]?.message).toBe("狀態不正確");
    expect(
      blockStatusInput.safeParse({ id: "b", status: "cancelled" }).success,
    ).toBe(true);
  });
});

describe("closeCheckinInput", () => {
  it("takes the shown block ids and the panel's day", () => {
    expect(
      closeCheckinInput.safeParse({ blockIds: ["b1"], today: "2026-11-05" })
        .success,
    ).toBe(true);
  });

  it("requires today to be a real date", () => {
    const missing = closeCheckinInput.safeParse({ blockIds: [] });
    expect(missing.success).toBe(false);
    const bad = closeCheckinInput.safeParse({
      blockIds: [],
      today: "2026-02-30",
    });
    expect(bad.success).toBe(false);
    expect(firstMessage(bad)).toBe("日期格式不正確");
  });
});

describe("classSkipInput", () => {
  it("accepts a session id and a real date", () => {
    expect(
      classSkipInput.safeParse({ sessionId: "s1", date: "2026-11-20" }).success,
    ).toBe(true);
  });

  it("rejects a bad date, an empty session id and non-objects without throwing", () => {
    const badDate = classSkipInput.safeParse({
      sessionId: "s1",
      date: "2026-02-30",
    });
    expect(badDate.success).toBe(false);
    expect(firstMessage(badDate)).toBe("日期格式不正確");
    const noSession = classSkipInput.safeParse({
      sessionId: "",
      date: "2026-11-20",
    });
    expect(noSession.success).toBe(false);
    expect(firstMessage(noSession)).toBe("輸入無效");
    expect(classSkipInput.safeParse(null).success).toBe(false);
  });
});
