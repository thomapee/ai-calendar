import { defaultSemester } from "../../shared/calendar";
import type { Repeat } from "../../shared/types";
import { htmlToText } from "./format";

/**
 * 國立彰化師範大學 (NCUE): TronClass has no class times, so they come from the school's public
 * course query (no login), and the semester's dates from its 行事曆, kept here by hand.
 */

export const NCUE_TRONCLASS = "https://tronclass.ncue.edu.tw";
const QUERY_URL = "https://webap0.ncue.edu.tw/DEANV2/Other/OB010";
const TIMEOUT_MS = 20_000;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** 節次 → start and end. */
const PERIODS: Record<number, readonly [string, string]> = {
  1: ["08:10", "09:00"],
  2: ["09:05", "09:55"],
  3: ["10:15", "11:05"],
  4: ["11:10", "12:00"],
  5: ["13:10", "14:00"],
  6: ["14:05", "14:55"],
  7: ["15:15", "16:05"],
  8: ["16:10", "17:00"],
  9: ["17:10", "18:00"],
  10: ["18:20", "19:10"],
  11: ["19:15", "20:05"],
  12: ["20:10", "21:00"],
  13: ["21:05", "21:55"],
};

type Semester = { start: string; end: string; noClass: readonly string[] };

/**
 * `學年_學期` → class dates and weekdays without class, from the official 行事曆. Other years use
 * the default semester (9/14 or 2/22, 18 weeks) with no days off.
 */
const SEMESTERS: Record<string, Semester> = {
  "115_1": {
    start: "2026-09-14",
    end: "2027-01-15",
    noClass: [
      "2026-09-25",
      "2026-09-28",
      "2026-10-09",
      "2026-10-26",
      "2026-12-03",
      "2026-12-25",
      "2027-01-01",
    ],
  },
  "115_2": {
    start: "2027-02-22",
    end: "2027-06-25",
    noClass: [
      "2027-03-01",
      "2027-04-05",
      "2027-04-06",
      "2027-04-07",
      "2027-04-08",
      "2027-04-30",
      "2027-06-09",
    ],
  },
};

/** An NCUE course in a known semester: what the query needs and when classes run. */
export type ClassTerm = Semester & {
  year: string;
  semester: string;
  code: string;
};

/** A weekly meeting; `weekday` 0 is Sunday. */
export type Meeting = {
  weekday: number;
  start: string;
  end: string;
  room: string;
};

/**
 * The course's NCUE semester, from a TronClass `course_code` like `115_1_41005`; `baseUrl` is the
 * saved (normalized) TronClass origin.
 */
export function ncueTerm(
  baseUrl: string,
  courseCode: string | null,
): ClassTerm | null {
  if (baseUrl !== NCUE_TRONCLASS) return null;
  const m = /^(\d+)_([12])_(\w+)$/.exec(courseCode?.trim() ?? "");
  if (!m) return null;
  const [, year, half, code] = m as unknown as [string, string, string, string];
  const semester = SEMESTERS[`${year}_${half}`] ?? {
    ...defaultSemester(Number(year) + 1911, half === "1" ? 1 : 2),
    noClass: [],
  };
  return { ...semester, year, semester: half, code };
}

const WEEKDAYS = "日一二三四五六";

/** A 時間地點 cell, e.g. `(一) 05-06 13102`; groups that can't be read are left out. */
export function parseTimePlace(text: string): Meeting[] {
  const meetings: Meeting[] = [];
  const group =
    /\(([日一二三四五六])\)\s*(\d{1,2})(?:\s*-\s*(\d{1,2}))?(?:[ \t]+([^\s(]+))?/g;
  for (const m of text.matchAll(group)) {
    const first = PERIODS[Number(m[2])];
    const last = PERIODS[Number(m[3] ?? m[2])];
    if (!first || !last || last[1] <= first[0]) continue;
    meetings.push({
      weekday: WEEKDAYS.indexOf(m[1]!),
      start: first[0],
      end: last[1],
      room: m[4] ?? "",
    });
  }
  return meetings;
}

const cell = (row: string, name: string): string =>
  htmlToText(
    new RegExp(`<td[^>]*data-th="${name}"[^>]*>([\\s\\S]*?)</td>`).exec(
      row,
    )?.[1] ?? "",
  );

/** The meetings of `code` in the query's result table. */
function meetingsIn(html: string, code: string): Meeting[] {
  const seen = new Set<string>();
  return html
    .split(/<tr\b/i)
    .filter((row) => cell(row, "課程代碼") === code)
    .flatMap((row) => parseTimePlace(cell(row, "時間地點")))
    .filter((m) => {
      const key = JSON.stringify(m);
      return !seen.has(key) && Boolean(seen.add(key));
    });
}

/** Looks up a course's weekly meetings in NCUE's public course query; throws when it can't. */
export async function lookupMeetings(
  term: ClassTerm,
  fetchFn: Fetch,
  signal?: AbortSignal,
): Promise<Meeting[]> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const page = await fetchFn(QUERY_URL, { signal: sig });
  if (!page.ok) throw new Error(`HTTP ${page.status}`);
  const token =
    /name="__RequestVerificationToken"[^>]*value="([^"]*)"/.exec(
      await page.text(),
    )?.[1] ?? "";
  if (!token) throw new Error("no anti-forgery token");
  const cookie = page.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const res = await fetchFn(QUERY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      Cookie: cookie,
    },
    body: new URLSearchParams({
      __RequestVerificationToken: token,
      sel_cls_branch: "D",
      sel_yms_year: term.year,
      sel_yms_smester: term.semester,
      scr_selcode: term.code,
      sel_cls_id: "",
      sel_sct_week: "",
      sub_name: "",
      emp_name: "",
      sel_scr_english: "",
      sel_SCR_IS_DIS_LEARN: "",
      CatchBot: "",
    }).toString(),
    signal: sig,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return meetingsIn(await res.text(), term.code);
}

const DAY_MS = 86_400_000;
const weekdayOf = (date: string): number =>
  new Date(`${date}T00:00:00Z`).getUTCDay();

/** The first date on or after `from` that falls on `weekday`. */
export function firstOn(from: string, weekday: number): string {
  const days = (weekday - weekdayOf(from) + 7) % 7;
  return new Date(Date.parse(`${from}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** A weekly class first held on `date`, ending with the term and skipping its days off. */
export function termRepeat(
  term: ClassTerm,
  date: string,
  skip: readonly string[] = [],
): Repeat {
  const day = weekdayOf(date);
  const off = term.noClass.filter(
    (d) =>
      d >= date && d <= term.end && weekdayOf(d) === day && !skip.includes(d),
  );
  return { until: term.end, skip: [...skip, ...off] };
}
