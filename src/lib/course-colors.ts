/** Colours handed to courses created by a timetable import, in order. */
export const COURSE_PALETTE = [
  "#2563eb",
  "#16a34a",
  "#dc2626",
  "#9333ea",
  "#ea580c",
  "#0891b2",
  "#ca8a04",
  "#db2777",
] as const;

/** The colour for the course that would be created after `count` existing ones. */
export const nextCourseColor = (count: number): string =>
  COURSE_PALETTE[count % COURSE_PALETTE.length] as string;
