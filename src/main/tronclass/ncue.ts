import { addDays, dayOfWeek, defaultSemester } from "../../shared/calendar";
import { htmlToText } from "./format";

/**
 * 國立彰化師範大學 (NCUE): everything that is the school's own, its TronClass, its sign-in, and
 * class times, which TronClass lacks, from its public course query (no login).
 */

export const NCUE_TRONCLASS = "https://tronclass.ncue.edu.tw";
/** The school's own sites: the login window stays on them. */
export const NCUE_DOMAIN = "ncue.edu.tw";

/**
 * NCUE's sign-in. Keycloak's own form asks for a CAPTCHA; its 統一身份認證登入 link leads to the
 * school's NetIQ sign-in, which does not.
 */
export const NCUE_LOGIN = {
  entry: { host: "identity.ncue.edu.tw", link: "a.sso-login-link" },
  host: "nam.ncue.edu.tw",
  username: "#Ecom_User_ID",
  password: "#Ecom_Password",
} as const;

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

/**
 * An NCUE course and its semester: what the query needs, and when classes run, by the rule
 * (from the week of 9/14 or 2/22, 18 weeks); holidays are left on the calendar.
 */
export type ClassTerm = {
  year: string;
  semester: string;
  code: string;
  start: string;
  end: string;
};

/** A weekly meeting; `weekday` 0 is Sunday. */
export type Meeting = {
  weekday: number;
  start: string;
  end: string;
  room: string;
};

/** The course's NCUE semester, from a TronClass `course_code` like `115_1_41005`. */
export function ncueTerm(courseCode: string | null): ClassTerm | null {
  const m = /^(\d+)_([12])_(\w+)$/.exec(courseCode?.trim() ?? "");
  if (!m) return null;
  const [, year, half, code] = m as unknown as [string, string, string, string];
  const dates = defaultSemester(Number(year) + 1911, half === "1" ? 1 : 2);
  return { ...dates, year, semester: half, code };
}

const WEEKDAYS = "日一二三四五六";

const RUN = String.raw`\d{1,2}(?:\s*-\s*\d{1,2})?`;
/** One weekday's group: its period runs joined by 、, then its room, which may hold spaces. */
const GROUP = new RegExp(
  String.raw`^\(([日一二三四五六])\)\s*(${RUN}(?:\s*[、,，]\s*${RUN})*)(.*)$`,
  "s",
);

/**
 * A 時間地點 cell, e.g. `(一) 05-06 13102` or `(四) 01-02、05-09 15104 水墨教室`: each period run
 * is a meeting. A run with a period not in `PERIODS` (the school lists a 14) is left out.
 */
export function parseTimePlace(text: string): Meeting[] {
  const meetings: Meeting[] = [];
  for (const group of text.split(/(?=\([日一二三四五六]\))/)) {
    const m = GROUP.exec(group.trim());
    if (!m) continue;
    const room = m[3]!.trim().replace(/\s+/g, " ");
    for (const run of m[2]!.split(/[、,，]/)) {
      const [from, to = from] = run.split("-").map((p) => Number(p.trim()));
      const first = PERIODS[from!];
      const last = PERIODS[to!];
      if (!first || !last || last[1] <= first[0]) continue;
      meetings.push({
        weekday: WEEKDAYS.indexOf(m[1]!),
        start: first[0],
        end: last[1],
        room,
      });
    }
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

/** The first date on or after `from` that falls on `weekday`. */
export function firstOn(from: string, weekday: number): string {
  return addDays(from, (weekday - dayOfWeek(from) + 7) % 7);
}

/**
 * A TronClass course name without its semester code and course number: `1151-國文(一)-00309` →
 * `國文(一)`. Any other shape is kept as it is.
 */
export function cleanCourseName(name: string): string {
  return /^\d{3,5}-(.+)-[0-9A-Za-z]+$/.exec(name)?.[1]?.trim() || name;
}
