import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  checkCandidate,
  checkCandidateAll,
  describeCheck,
  freeIntervals,
  toBusy,
  type Busy,
  type Interval,
} from "./slots";
import type { WeekEvent } from "./week-types";

const TZ = "Asia/Taipei";
// 2026-11-09 00:00 in Asia/Taipei (UTC+8, no DST)
const DAY = Date.UTC(2026, 10, 8, 16, 0, 0);
const HOUR = 3_600_000;
const MIN = 60_000;
const h = (hours: number): number => DAY + hours * HOUR;
const iv = (a: number, b: number): Interval => ({ start: h(a), end: h(b) });
const busy = (a: number, b: number, id = "x"): Busy => ({
  ...iv(a, b),
  id,
  kind: "commitment",
  title: "Lab",
});

const WINDOWS = [iv(8, 12), iv(13, 23)];
const arbBusy = fc
  .tuple(fc.integer({ min: 0, max: 287 }), fc.integer({ min: 1, max: 48 }))
  .map(([s, len]) => ({
    start: DAY + s * 5 * MIN,
    end: DAY + (s + len) * 5 * MIN,
  }));
const arbBusyList = fc.array(arbBusy, { maxLength: 10 });
const arbRange = fc
  .tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 20, max: 188 }))
  .map(([s, len]) => ({
    start: DAY + s * 5 * MIN,
    end: DAY + (s + len) * 5 * MIN,
  }));

const overlaps = (a: Interval, b: Interval): boolean =>
  a.start < b.end && b.start < a.end;

describe("checkCandidate", () => {
  it("ok when inside window and free", () =>
    expect(
      checkCandidate(iv(19, 20), { busy: [], windows: [iv(8, 23)] }).status,
    ).toBe("ok"));
  it("deadline beats clash", () =>
    expect(
      checkCandidate(iv(19, 21), {
        busy: [busy(20, 22)],
        windows: [iv(8, 23)],
        deadline: h(20),
      }).status,
    ).toBe("after_deadline"));
  it("touching edges are not a clash", () =>
    expect(
      checkCandidate(iv(10, 11), {
        busy: [busy(11, 12)],
        windows: [iv(8, 23)],
      }).status,
    ).toBe("ok"));
  it("ignores the block being moved", () =>
    expect(
      checkCandidate(iv(10, 11), {
        busy: [busy(10, 11, "b1")],
        windows: [iv(8, 23)],
        ignoreId: "b1",
      }).status,
    ).toBe("ok"));
  it("no deadline means no deadline check", () =>
    expect(
      checkCandidate(iv(22, 23), {
        busy: [],
        windows: [iv(8, 23)],
        deadline: null,
      }).status,
    ).toBe("ok"));
  it("clash beats outside_window and lists every overlap", () => {
    const r = checkCandidate(iv(6, 9), {
      busy: [busy(5, 7, "a"), busy(8, 10, "b")],
      windows: [iv(8, 23)],
    });
    expect(r.status).toBe("clash");
    expect(r.clashes.map((c) => c.id)).toEqual(["a", "b"]);
  });
  it("outside_window when not fully inside one window", () =>
    expect(
      checkCandidate(iv(11, 14), { busy: [], windows: WINDOWS }).status,
    ).toBe("outside_window"));
  it("deadline equal to candidate end is fine", () =>
    expect(
      checkCandidate(iv(19, 20), {
        busy: [],
        windows: [iv(8, 23)],
        deadline: h(20),
      }).status,
    ).toBe("ok"));
});

describe("checkCandidateAll", () => {
  const ctx = { windows: [iv(8, 23)], tz: TZ, now: h(0) };
  const block = (a: number, b: number, id: string, title: string): Busy => ({
    ...iv(a, b),
    id,
    kind: "block",
    title,
  });

  it("returns both the deadline and the clash", () =>
    expect(
      checkCandidateAll(iv(19, 21), {
        ...ctx,
        busy: [busy(20, 22)],
        deadline: h(20),
      }),
    ).toEqual([
      { status: "after_deadline", message: "已超過截止（11/09（一）20:00）" },
      {
        status: "clash",
        message: "會撞到 Lab（20:00–22:00）",
        with: { kind: "commitment", id: "x", title: "Lab" },
      },
    ]));

  it("returns one clash per busy interval hit", () =>
    expect(
      checkCandidateAll(iv(10, 12), {
        ...ctx,
        busy: [block(9, 10.5, "b1", "讀書"), block(11.5, 13, "b2", "報告")],
      }),
    ).toEqual([
      {
        status: "clash",
        message: "會撞到 讀書（09:00–10:30）",
        with: { kind: "block", id: "b1", title: "讀書" },
      },
      {
        status: "clash",
        message: "會撞到 報告（11:30–13:00）",
        with: { kind: "block", id: "b2", title: "報告" },
      },
    ]));

  it("flags a start before now", () =>
    expect(
      checkCandidateAll(iv(10, 11), { ...ctx, busy: [], now: h(10.5) }),
    ).toEqual([{ status: "in_the_past", message: "這個時段已經過去了" }]));

  it("flags outside the window and crossing midnight", () =>
    expect(checkCandidateAll(iv(23.5, 24.5), { ...ctx, busy: [] })).toEqual([
      { status: "outside_window", message: "不在可讀書時段" },
      { status: "crosses_midnight", message: "時段不能跨過午夜" },
    ]));

  it("returns nothing for an ok candidate, even ending at midnight", () => {
    expect(checkCandidateAll(iv(19, 20), { ...ctx, busy: [] })).toEqual([]);
    expect(
      checkCandidateAll(iv(23, 24), { ...ctx, busy: [], windows: [iv(8, 24)] }),
    ).toEqual([]);
  });
});

describe("freeIntervals", () => {
  it("subtracts busy from windows within range", () => {
    expect(freeIntervals(iv(0, 24), [iv(9, 10)], [iv(8, 12)])).toEqual([
      iv(8, 9),
      iv(10, 12),
    ]);
  });
  it("drops pieces shorter than minMinutes", () => {
    const b = { start: h(8) + 10 * MIN, end: h(12) };
    expect(freeIntervals(iv(0, 24), [b], [iv(8, 12)])).toEqual([]);
    expect(freeIntervals(iv(0, 24), [b], [iv(8, 12)], 10)).toEqual([
      { start: h(8), end: h(8) + 10 * MIN },
    ]);
  });

  it("free intervals never overlap busy and stay inside windows", () =>
    fc.assert(
      fc.property(arbBusyList, arbRange, (b, r) => {
        const free = freeIntervals(r, b, WINDOWS);
        for (const [i, f] of free.entries()) {
          expect(b.some((x) => overlaps(x, f))).toBe(false);
          expect(
            WINDOWS.some((w) => w.start <= f.start && f.end <= w.end),
          ).toBe(true);
          expect(f.start >= r.start && f.end <= r.end).toBe(true);
          expect(f.end - f.start).toBeGreaterThanOrEqual(15 * MIN);
          const prev = free[i - 1];
          if (prev) expect(prev.end).toBeLessThanOrEqual(f.start);
        }
      }),
    ));

  it("a candidate inside a free interval is ok", () =>
    fc.assert(
      fc.property(arbBusyList, arbRange, (b, r) => {
        const busyList: Busy[] = b.map((x, i) => ({
          ...x,
          id: String(i),
          kind: "commitment",
          title: "t",
        }));
        for (const f of freeIntervals(r, b, WINDOWS)) {
          expect(
            checkCandidate(f, { busy: busyList, windows: WINDOWS }).status,
          ).toBe("ok");
        }
      }),
    ));
});

describe("describeCheck", () => {
  it("ok", () =>
    expect(describeCheck({ status: "ok", clashes: [] }, { tz: TZ })).toBe(
      "可以放",
    ));
  it("after_deadline", () =>
    expect(
      describeCheck(
        { status: "after_deadline", clashes: [] },
        { tz: TZ, deadline: h(23) + 59 * MIN },
      ),
    ).toBe("已超過截止（11/09（一）23:59）"));
  it("clash", () =>
    expect(
      describeCheck(
        { status: "clash", clashes: [{ ...busy(10, 11.5), title: "微積分" }] },
        { tz: TZ },
      ),
    ).toBe("會撞到 微積分（10:00–11:30）"));
  it("outside_window", () =>
    expect(
      describeCheck({ status: "outside_window", clashes: [] }, { tz: TZ }),
    ).toBe("不在可讀書時段"));
});

describe("toBusy", () => {
  const ev = (
    id: string,
    kind: WeekEvent["kind"],
    blockStatus?: WeekEvent["blockStatus"],
    allDay?: boolean,
  ): WeekEvent => ({
    id,
    kind,
    title: id,
    start: h(1),
    end: h(2),
    color: null,
    blockStatus,
    allDay,
  });
  it("keeps everything except done blocks", () => {
    const out = toBusy([
      ev("c", "class"),
      ev("m", "commitment"),
      ev("p", "block", "planned"),
      ev("x", "block", "missed"),
      ev("d", "block", "done"),
    ]);
    expect(out.map((b) => b.id)).toEqual(["c", "m", "p", "x"]);
    expect(out[0]).toEqual({
      id: "c",
      kind: "class",
      title: "c",
      start: h(1),
      end: h(2),
    });
  });
  it("drops all-day imported events and keeps timed ones", () => {
    const out = toBusy([
      ev("t", "imported", undefined, false),
      ev("a", "imported", undefined, true),
    ]);
    expect(out.map((b) => b.id)).toEqual(["t"]);
    expect(out[0]?.kind).toBe("imported");
  });
});
