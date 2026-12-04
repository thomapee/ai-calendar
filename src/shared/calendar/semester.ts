import { addDays, weekStart } from "./dates";

/** A semester is 18 weeks long. */
const WEEKS = 18;

/** First and last day of a semester starting on `start`. */
function span(start: string): { start: string; end: string } {
  return { start, end: addDays(start, WEEKS * 7 - 1) };
}

/**
 * 上學期 starts in the week of 9/14 of `year`, 下學期 in the week of 2/22 of the next year, on
 * its Monday, as classes do.
 */
export function defaultSemester(
  year: number,
  half: 1 | 2,
): { start: string; end: string } {
  return span(weekStart(half === 1 ? `${year}-09-14` : `${year + 1}-02-22`, 1));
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
