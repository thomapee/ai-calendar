import type { CaptureResult, ItemCard, SessionCard } from "./capture";

/** One hand label, as in `eval/capture/expected.json` (rules: `eval/README.md`). */
export type ExpectedItem = {
  kind: string;
  title: string;
  titleAlt?: string[];
  titleContains?: string[][];
  course: string | null;
  courseNullOk?: boolean;
  due: string | null;
  notes: string | null;
  notesContains?: string[][];
  optional?: boolean;
  anchor?: { relativeDays?: number; headerVisible?: boolean };
};

export type ExpectedSession = {
  weekday: number;
  start: string;
  end: string;
  course: string;
  room: string;
  roomAlt?: string[];
};

export type ExpectedEntry = {
  items?: ExpectedItem[];
  sessions?: ExpectedSession[];
};

export type EvalResult = {
  id: string;
  run: number;
  /** `null` stands for a failed call: it scores as an empty prediction. */
  result: CaptureResult | null;
};

export type Ratio = { right: number; total: number };

export type Score = {
  /** Micro average over every scored item field (no-item and spurious included). */
  fieldAccuracy: number;
  fields: Ratio;
  perField: Record<"kind" | "title" | "course" | "due" | "notes", Ratio>;
  /** Share of required expected cards with all five fields right (empty inputs count as one). */
  cardNoEdit: number;
  cards: Ratio;
  /** `fieldAccuracy` without excusing a flagged card's wrong due on a relative-date label. */
  fieldAccuracyStrict: number;
  fieldsStrict: Ratio;
  /** `cardNoEdit` without that excuse: a flagged card with a wrong due needs an edit. */
  cardNoEditStrict: number;
  cardsStrict: Ratio;
  /** Share of `headerVisible: false` labels with at least one flagged card that fits them. */
  markerRecall: number;
  /** Flagged cards that fit such a label, divided by all flagged cards. */
  markerPrecision: number;
  /** Flagged items over all returned items. */
  flaggedRate: number;
  sessionAccuracy: number;
  sessions: Ratio;
  leaks: { chars: string[]; words: string[] };
  /** Keyed by input id; one "right/total [wrong fields]" string per run. */
  perInput: Record<string, string[]>;
};

const SIMPLIFIED = [
  ..."这们说时间课习题业务让还对应该关发现实验写问认为从开会议点电脑书学报组织师选择讨论总结过计划邮项终转记录统测试细满钟节楼层样处资图线网页软们个为么没经显优质创际观厅专买卖",
];
export const MAINLAND_WORDS = [
  "视频",
  "視頻",
  "軟件",
  "质量",
  "質量",
  "信息",
  "網絡",
  "鼠標",
  "數據庫",
];

const FIELDS = ["kind", "title", "course", "due", "notes"] as const;

const norm = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");

const groupsOk = (groups: string[][], s: string) => {
  const n = norm(s);
  return groups.some((g) => g.every((x) => n.includes(norm(x))));
};

const minute = (s: string | null) =>
  s ? Math.floor(new Date(s).getTime() / 60000) : null;

const titleOk = (e: ExpectedItem, t: string) => {
  const n = norm(t);
  return (
    n === norm(e.title) ||
    (e.titleAlt ?? []).some((a) => n === norm(a)) ||
    groupsOk(e.titleContains ?? [], t)
  );
};

const toMin = (t: string) => {
  const [h, m] = t.split(":");
  return Number(h) * 60 + Number(m);
};

export function scoreSessions(
  expected: ExpectedSession[],
  predicted: SessionCard[],
): { right: number; total: number; wrong: string[] } {
  const sorted = [...predicted].sort(
    (a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start),
  );
  const merged: SessionCard[] = [];
  for (const s of sorted) {
    const last = merged.at(-1);
    if (
      last &&
      last.weekday === s.weekday &&
      last.courseName === s.courseName &&
      norm(last.location) === norm(s.location) &&
      toMin(s.start) - toMin(last.end) <= 10
    ) {
      last.end = s.end;
    } else {
      merged.push({ ...s });
    }
  }
  let right = 0;
  let total = 0;
  const wrong: string[] = [];
  const rec = (ok: boolean, f: string) => {
    total++;
    if (ok) right++;
    else wrong.push(f);
  };
  const used = new Set<number>();
  for (const e of expected) {
    const i = merged.findIndex(
      (p, j) => !used.has(j) && p.weekday === e.weekday && p.start === e.start,
    );
    if (i < 0) {
      for (let k = 0; k < 5; k++) rec(false, "session-missing");
      continue;
    }
    used.add(i);
    const p = merged[i]!;
    const nr = norm(p.location);
    const cands = [e.room, ...(e.roomAlt ?? [])].map(norm);
    const roomOk =
      cands.includes(nr) ||
      cands.some(
        (c) =>
          (c.length >= 3 && nr.includes(c)) ||
          (nr.length >= 3 && c.includes(nr)),
      );
    rec(p.weekday === e.weekday, "weekday");
    rec(p.start === e.start, "start");
    rec(p.end === e.end, "end");
    rec(p.courseName === e.course, "course");
    rec(roomOk, "room");
  }
  merged.forEach((_, j) => {
    if (!used.has(j))
      for (let k = 0; k < 5; k++) rec(false, "session-spurious");
  });
  return { right, total, wrong };
}

const ratio = (r: Ratio) => (r.total ? r.right / r.total : 1);

/** Scores app-pipeline results against labels, following the rules in `eval/README.md`. */
export function scoreRun(
  expected: Record<string, ExpectedEntry>,
  results: EvalResult[],
): Score {
  const fields: Ratio = { right: 0, total: 0 };
  const perField = Object.fromEntries(
    FIELDS.map((f) => [f, { right: 0, total: 0 }]),
  ) as Score["perField"];
  const cards: Ratio = { right: 0, total: 0 };
  // Dues and cards counted right only because a flagged relative due was excused.
  let excusedFields = 0;
  let excusedCards = 0;
  const sessions: Ratio = { right: 0, total: 0 };
  const perInput: Record<string, string[]> = {};
  const texts: string[] = [];
  let hidden = 0;
  let hiddenFlagged = 0;
  let flagged = 0;
  let flaggedCorrect = 0;
  let allItems = 0;

  for (const r of results) {
    const exp = expected[r.id];
    if (!exp) throw new Error(`no label for ${r.id}`);
    let right = 0;
    let total = 0;
    const wrong: string[] = [];
    const rec = (ok: boolean, f: string) => {
      total++;
      if (ok) right++;
      else wrong.push(f);
    };
    const note = () => {
      (perInput[r.id] ??= []).push(
        `${right}/${total}${wrong.length ? ` [${wrong.join(",")}]` : ""}`,
      );
    };

    const res = r.result;
    if (res?.kind === "timetable") {
      for (const s of res.sessions)
        texts.push(s.courseName ?? "", s.location ?? "");
    }
    if (exp.sessions) {
      const s = scoreSessions(
        exp.sessions,
        res?.kind === "timetable" ? res.sessions : [],
      );
      right = s.right;
      total = s.total;
      wrong.push(...s.wrong);
      sessions.right += s.right;
      sessions.total += s.total;
      note();
      continue;
    }

    const pred: ItemCard[] = res?.kind === "item" ? res.items : [];
    for (const p of pred) {
      texts.push(p.title, p.notes ?? "", p.courseName ?? "");
      allItems++;
      if (p.needsConfirm) flagged++;
    }
    const used = new Set<number>();
    const matches: number[] = [];
    const find = (e: ExpectedItem) => {
      const due = e.due;
      let i = pred.findIndex(
        (p, j) => !used.has(j) && due && p.due && minute(p.due) === minute(due),
      );
      if (i < 0)
        i = pred.findIndex((p, j) => !used.has(j) && titleOk(e, p.title));
      if (i >= 0) used.add(i);
      return i;
    };
    const items = exp.items ?? [];
    items.forEach((e, k) => {
      matches[k] = e.optional ? -1 : find(e);
    });
    items.forEach((e, k) => {
      if (e.optional) matches[k] = find(e);
    });

    // A flagged card belongs to a hidden-header label when it was matched to it,
    // or when its title fits the label (the date may be off, which is why it is flagged).
    const hiddenLabels = items
      .map((e, k) => ({ e, k }))
      .filter(({ e }) => e.anchor?.headerVisible === false);
    const fits = (j: number, { e, k }: (typeof hiddenLabels)[number]) =>
      matches[k] === j || titleOk(e, pred[j]!.title);
    for (const h of hiddenLabels) {
      hidden++;
      if (pred.some((p, j) => p.needsConfirm && fits(j, h))) hiddenFlagged++;
    }
    pred.forEach((p, j) => {
      if (p.needsConfirm && hiddenLabels.some((h) => fits(j, h)))
        flaggedCorrect++;
    });

    const required = items.filter((e) => !e.optional);
    const spurious = pred.length - used.size;
    if (required.length === 0) {
      cards.total++;
      if (!spurious) {
        cards.right++;
        for (let k = 0; k < 5; k++) rec(true, "noitem");
      } else {
        for (let q = 0; q < spurious * 5; q++) rec(false, "spurious");
      }
    } else {
      items.forEach((e, k) => {
        if (e.optional) return;
        const p = matches[k]! >= 0 ? pred[matches[k]!] : undefined;
        cards.total++;
        if (!p) {
          for (const f of FIELDS) {
            perField[f].total++;
            rec(false, `${f}(unmatched)`);
          }
          return;
        }
        const dueRight =
          e.due == null ? !p.due : minute(p.due) === minute(e.due);
        const excused =
          !dueRight && e.anchor?.relativeDays != null && p.needsConfirm;
        const oks: Record<(typeof FIELDS)[number], boolean> = {
          kind: p.kind === e.kind,
          title: titleOk(e, p.title),
          course:
            (p.courseName || null) === (e.course || null) ||
            (e.courseNullOk === true && !p.courseName),
          due: dueRight || excused,
          notes:
            e.notes == null
              ? !(p.notes ?? "").trim()
              : !!(p.notes ?? "").trim() &&
                groupsOk(e.notesContains ?? [], p.notes ?? ""),
        };
        if (excused) excusedFields++;
        if (Object.values(oks).every(Boolean)) {
          cards.right++;
          if (excused) excusedCards++;
        }
        for (const f of FIELDS) {
          perField[f].total++;
          if (oks[f]) perField[f].right++;
          rec(oks[f], f);
        }
      });
      for (let q = 0; q < spurious * 5; q++) rec(false, "spurious");
    }
    fields.right += right;
    fields.total += total;
    note();
  }

  const text = texts.join("\n");
  const fieldsStrict = {
    right: fields.right - excusedFields,
    total: fields.total,
  };
  const cardsStrict = { right: cards.right - excusedCards, total: cards.total };
  return {
    fieldAccuracy: ratio(fields),
    fields,
    perField,
    cardNoEdit: ratio(cards),
    cards,
    fieldAccuracyStrict: ratio(fieldsStrict),
    fieldsStrict,
    cardNoEditStrict: ratio(cardsStrict),
    cardsStrict,
    markerRecall: hidden ? hiddenFlagged / hidden : 1,
    markerPrecision: flagged ? flaggedCorrect / flagged : 1,
    flaggedRate: allItems ? flagged / allItems : 0,
    sessionAccuracy: ratio(sessions),
    sessions,
    leaks: {
      chars: SIMPLIFIED.filter((c) => text.includes(c)),
      words: MAINLAND_WORDS.filter((w) => text.includes(w)),
    },
    perInput,
  };
}
