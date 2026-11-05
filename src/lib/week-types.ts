import type { Interval } from "./slots";

export type WeekEvent = {
  id: string;
  kind: "class" | "commitment" | "block" | "imported";
  title: string;
  start: number;
  end: number;
  color: string | null;
  sessionId?: string;
  itemId?: string;
  stepId?: string;
  blockStatus?: "planned" | "done" | "missed";
  location?: string | null;
  allDay?: boolean;
};

export type WeekData = {
  weekStart: string;
  days: string[];
  events: WeekEvent[];
  windows: Interval[];
  semesterSet: boolean;
  semesterWeek: number | null;
};
