import type { Interval } from "./slots";

export type WeekEvent = {
  id: string;
  kind: "class" | "commitment" | "block";
  title: string;
  start: number;
  end: number;
  color: string | null;
  itemId?: string;
  stepId?: string;
  blockStatus?: "planned" | "done" | "missed";
  location?: string | null;
};

export type WeekData = {
  weekStart: string;
  days: string[];
  events: WeekEvent[];
  windows: Interval[];
  semesterSet: boolean;
  semesterWeek: number | null;
};
