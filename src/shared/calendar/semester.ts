import { addDays } from "./dates";

/** A semester is 18 weeks long. */
const WEEKS = 18;

/** First and last day of a semester starting on `start`. */
function span(start: string): { start: string; end: string } {
  return { start, end: addDays(start, WEEKS * 7 - 1) };
}

/** 上學期 starts on 9/14 of `year`, 下學期 on 2/22 of the next year. */
export function defaultSemester(
  year: number,
  half: 1 | 2,
): { start: string; end: string } {
  return span(half === 1 ? `${year}-09-14` : `${year + 1}-02-22`);
}

/**
 * The semester a date falls in, or the next one when it falls in a break: what a weekly class
 * starting on that date runs within.
 */
export function semesterOf(date: string): { start: string; end: string } {
  const year = Number(date.slice(0, 4));
  const candidates = [
    defaultSemester(year - 1, 1),
    defaultSemester(year - 1, 2),
    defaultSemester(year, 1),
  ];
  return candidates.find((s) => date <= s.end)!;
}
