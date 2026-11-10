import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CaptureResult, ItemCard } from "./capture";
import {
  scoreRun,
  type EvalResult,
  type ExpectedEntry,
  type ExpectedItem,
} from "./eval-score";

const label = (o: Partial<ExpectedItem> = {}): ExpectedItem => ({
  kind: "assignment",
  title: "期中報告",
  course: "國文(一)",
  due: "2026-11-20T23:59:00+08:00",
  notes: null,
  ...o,
});

const card = (o: Partial<ItemCard> = {}): ItemCard => ({
  kind: "assignment",
  title: "期中報告",
  courseId: null,
  courseName: "國文(一)",
  due: "2026-11-20T23:59:00+08:00",
  needsConfirm: false,
  notes: null,
  cancelsClass: false,
  skipSessionId: null,
  ...o,
});

const run = (id: string, items: ItemCard[], entry: ExpectedEntry) =>
  scoreRun({ [id]: entry }, [
    {
      id,
      run: 0,
      result: items.length ? { kind: "item", items } : { kind: "empty" },
    },
  ]);

describe("scoreRun on hand-made fixtures", () => {
  it("scores a perfect card as 5/5", () => {
    const s = run("t", [card()], { items: [label()] });
    expect(s.fields).toEqual({ right: 5, total: 5 });
    expect(s.cardNoEdit).toBe(1);
  });

  it("accepts a titleContains group (AND inside, OR across)", () => {
    const entry = {
      items: [label({ titleContains: [["期中", "報告"], ["midterm"]] })],
    };
    const title = (t: string) => run("t", [card({ title: t })], entry);
    expect(title("報告：期中").perField.title.right).toBe(1);
    expect(title("Midterm!").perField.title.right).toBe(1);
    expect(title("期中").perField.title.right).toBe(0);
  });

  it("neither rewards nor penalises an optional item", () => {
    const entry = {
      items: [label(), label({ title: "加分題", optional: true, due: null })],
    };
    expect(run("t", [card()], entry).fields).toEqual({ right: 5, total: 5 });
    const withOpt = run(
      "t",
      [card(), card({ title: "加分題", due: null })],
      entry,
    );
    expect(withOpt.fields).toEqual({ right: 5, total: 5 });
    expect(withOpt.cards).toEqual({ right: 1, total: 1 });
  });

  it("accepts a null course when courseNullOk, but not a wrong one", () => {
    const entry = { items: [label({ course: null, courseNullOk: true })] };
    expect(run("t", [card({ courseName: null })], entry).fieldAccuracy).toBe(1);
    expect(
      run("t", [card({ courseName: "英文(一)" })], entry).perField.course.right,
    ).toBe(0);
  });

  it("counts a spurious item against fields and cards", () => {
    const s = run("t", [card(), card({ title: "多出來", due: null })], {
      items: [label()],
    });
    expect(s.fields).toEqual({ right: 5, total: 10 });
    const empty = run("e", [card()], { items: [] });
    expect(empty.cards).toEqual({ right: 0, total: 1 });
    expect(empty.fields).toEqual({ right: 0, total: 5 });
    expect(run("e", [], { items: [] }).fieldAccuracy).toBe(1);
  });

  it("compares due as an instant across offsets", () => {
    const s = run("t", [card({ due: "2026-11-20T15:59:00.000Z" })], {
      items: [label()],
    });
    expect(s.perField.due).toEqual({ right: 1, total: 1 });
  });

  it("scores notes: null label needs empty notes, else keywords", () => {
    const withNotes = {
      items: [label({ notes: "5 分鐘", notesContains: [["5 分鐘"]] })],
    };
    const notes = (n: string | null, e: ExpectedEntry) =>
      run("t", [card({ notes: n })], e).perField.notes.right;
    expect(notes("約 5 分鐘", withNotes)).toBe(1);
    expect(notes(null, withNotes)).toBe(0);
    expect(notes("多餘", { items: [label()] })).toBe(0);
  });

  it("computes marker recall and precision over headerVisible:false labels", () => {
    const anchored = (
      title: string,
      due: string,
      headerVisible: boolean,
    ): ExpectedItem =>
      label({
        title,
        titleContains: [[title]],
        due,
        anchor: { relativeDays: 1, headerVisible },
      });
    const entry = {
      items: [
        anchored("A", "2026-10-20T15:00:00+08:00", false),
        anchored("B", "2026-10-21T15:00:00+08:00", false),
        anchored("C", "2026-11-03T12:00:00+08:00", true),
      ],
    };
    const s = run(
      "t",
      [
        card({
          title: "A",
          due: "2026-10-20T15:00:00+08:00",
          needsConfirm: true,
        }),
        card({ title: "B", due: "2026-10-21T15:00:00+08:00" }),
        card({
          title: "C",
          due: "2026-11-03T12:00:00+08:00",
          needsConfirm: true,
        }),
      ],
      entry,
    );
    expect(s.markerRecall).toBe(0.5);
    expect(s.markerPrecision).toBe(0.5);
    expect(s.flaggedRate).toBeCloseTo(2 / 3);
  });

  it("counts a flagged card that fits a hidden-header label by title, whatever its due", () => {
    const entry = {
      items: [
        label({
          title: "提出疑問",
          titleContains: [["疑問"]],
          optional: true,
          due: "2026-10-20T15:00:00+08:00",
          anchor: { relativeDays: 1, headerVisible: false },
        }),
      ],
    };
    const s = run(
      "t",
      [
        card({
          title: "提出疑問",
          due: "2026-11-06T07:00:00.000Z",
          needsConfirm: true,
        }),
      ],
      entry,
    );
    expect(s.markerRecall).toBe(1);
    expect(s.markerPrecision).toBe(1);
    expect(s.fields.total).toBe(5);
    expect(s.fields.right).toBe(5);
  });

  describe("strict scores", () => {
    const relative = {
      items: [label({ anchor: { relativeDays: 1, headerVisible: false } })],
    };
    const WRONG = "2026-11-21T23:59:00+08:00";

    it("penalises an unflagged wrong due in both", () => {
      const s = run("t", [card({ due: WRONG })], relative);
      expect(s.fields).toEqual({ right: 4, total: 5 });
      expect(s.fieldsStrict).toEqual({ right: 4, total: 5 });
      expect(s.cardNoEdit).toBe(0);
      expect(s.cardNoEditStrict).toBe(0);
    });

    it("penalises a flagged wrong due only in strict", () => {
      const s = run("t", [card({ due: WRONG, needsConfirm: true })], relative);
      expect(s.fields).toEqual({ right: 5, total: 5 });
      expect(s.fieldAccuracy).toBe(1);
      expect(s.cardNoEdit).toBe(1);
      expect(s.fieldsStrict).toEqual({ right: 4, total: 5 });
      expect(s.fieldAccuracyStrict).toBeCloseTo(0.8);
      expect(s.cardsStrict).toEqual({ right: 0, total: 1 });
      expect(s.cardNoEditStrict).toBe(0);
    });

    it("counts a flagged right due as correct in both", () => {
      const s = run("t", [card({ needsConfirm: true })], relative);
      expect(s.fieldAccuracy).toBe(1);
      expect(s.fieldAccuracyStrict).toBe(1);
      expect(s.cardNoEdit).toBe(1);
      expect(s.cardNoEditStrict).toBe(1);
    });
  });

  it("flags mainland characters and words in card text", () => {
    const s = run("t", [card({ title: "视频 作业", notes: "軟件" })], {
      items: [label()],
    });
    expect(s.leaks.chars).toContain("业");
    expect(s.leaks.words).toEqual(["视频", "軟件"]);
    expect(run("t", [card()], { items: [label()] }).leaks).toEqual({
      chars: [],
      words: [],
    });
  });

  it("does not flag 划, which Traditional Chinese also uses", () => {
    const s = run("t", [card({ title: "划船社 迎新" })], { items: [label()] });
    expect(s.leaks.chars).toEqual([]);
  });

  it("scores timetable sessions, merging contiguous periods", () => {
    const entry: ExpectedEntry = {
      sessions: [
        {
          weekday: 1,
          start: "10:15",
          end: "12:00",
          course: "體育(一)",
          room: "進德體育館 體育館",
        },
      ],
    };
    const part = (start: string, end: string) => ({
      weekday: 1,
      start,
      end,
      courseName: "體育(一)",
      location: "進德體育館 體育館",
    });
    const result: CaptureResult = {
      kind: "timetable",
      sessions: [part("10:15", "11:05"), part("11:10", "12:00")],
    };
    const s = scoreRun({ x: entry }, [{ id: "x", run: 0, result }]);
    expect(s.sessions).toEqual({ right: 5, total: 5 });
  });
});

type SpikeOut = {
  items?: Array<{
    kind: string;
    title: string;
    course: string | null;
    notes: string | null;
    dueResolved?: string | null;
    dateUncertain?: boolean;
    cancelsClass?: boolean;
  }>;
  sessions?: Array<{
    weekday: number;
    start: string;
    end: string;
    course: string;
    room: string;
  }>;
};

/** Converts a spike result row to the app's CaptureResult shape. */
function fromSpike(out: SpikeOut): CaptureResult {
  if (out.sessions?.length) {
    return {
      kind: "timetable",
      sessions: out.sessions.map((s) => ({
        weekday: s.weekday,
        start: s.start,
        end: s.end,
        courseName: s.course,
        location: s.room,
      })),
    };
  }
  const items = (out.items ?? []).map((i): ItemCard => ({
    kind: i.kind as ItemCard["kind"],
    title: i.title,
    courseId: null,
    courseName: i.course || null,
    due: i.dueResolved ?? null,
    needsConfirm: i.dateUncertain === true,
    notes: i.notes,
    cancelsClass: i.cancelsClass === true,
    skipSessionId: null,
  }));
  return items.length ? { kind: "item", items } : { kind: "empty" };
}

describe("regression against the spike scorer (ADR 0004 v3, real set)", () => {
  it("reproduces 91.0% fields and 76.0% cards", () => {
    const read = (rel: string): unknown =>
      JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
    const fixture = read("./__fixtures__/spike-v3-real.json") as {
      results: Array<{ id: string; run: number; out: SpikeOut }>;
    };
    const expected = read("../../../eval/capture/real/expected.json") as Record<
      string,
      ExpectedEntry
    >;
    const results: EvalResult[] = fixture.results.map((r) => ({
      id: r.id,
      run: r.run,
      result: fromSpike(r.out),
    }));
    expect(results).toHaveLength(50);
    const s = scoreRun(expected, results);
    expect(s.fields).toEqual({ right: 232, total: 255 });
    expect((s.fieldAccuracy * 100).toFixed(1)).toBe("91.0");
    expect(s.cards).toEqual({ right: 38, total: 50 });
    expect((s.cardNoEdit * 100).toFixed(1)).toBe("76.0");
    // No scored card in the v3 run is flagged with a wrong due, so strict equals lenient.
    expect(s.fieldsStrict).toEqual({ right: 232, total: 255 });
    expect(s.cardsStrict).toEqual({ right: 38, total: 50 });
    expect(s.sessions).toEqual({ right: 500, total: 500 });
  });
});
