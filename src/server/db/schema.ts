import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export type StudyWindows = Record<
  "1" | "2" | "3" | "4" | "5" | "6" | "7",
  { start: string; end: string } | null
>;

const DEFAULT_STUDY_WINDOWS = JSON.stringify(
  Object.fromEntries(
    ["1", "2", "3", "4", "5", "6", "7"].map((day) => [
      day,
      { start: "08:00", end: "23:00" },
    ]),
  ),
);

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  semesterStart: text("semester_start"),
  semesterEnd: text("semester_end"),
  studyWindows: text("study_windows").notNull().default(DEFAULT_STUDY_WINDOWS),
});

export const courses = sqliteTable("courses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  code: text("code"),
  color: text("color").notNull(),
});

export const classSessions = sqliteTable("class_sessions", {
  id: text("id").primaryKey(),
  courseId: text("course_id")
    .notNull()
    .references(() => courses.id, { onDelete: "cascade" }),
  weekday: integer("weekday").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  location: text("location"),
});

export const classSkips = sqliteTable(
  "class_skips",
  {
    sessionId: text("session_id")
      .notNull()
      .references(() => classSessions.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.date] })],
);

export const commitments = sqliteTable("commitments", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["job", "club", "other"] }).notNull(),
  weekday: integer("weekday").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
});

export const items = sqliteTable("items", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["assignment", "exam", "other"] }).notNull(),
  title: text("title").notNull(),
  courseId: text("course_id").references(() => courses.id, {
    onDelete: "set null",
  }),
  due: text("due"),
  notes: text("notes"),
  estimateMinutes: integer("estimate_minutes"),
  status: text("status", { enum: ["open", "done", "dropped"] })
    .notNull()
    .default("open"),
  origin: text("origin", { enum: ["manual", "capture", "ics", "agent"] })
    .notNull()
    .default("manual"),
  createdAt: text("created_at").notNull(),
});

export const steps = sqliteTable("steps", {
  id: text("id").primaryKey(),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  minutes: integer("minutes").notNull(),
  position: integer("position").notNull(),
  status: text("status", { enum: ["todo", "done", "dropped"] })
    .notNull()
    .default("todo"),
});

export const blocks = sqliteTable("blocks", {
  id: text("id").primaryKey(),
  itemId: text("item_id")
    .notNull()
    .references(() => items.id, { onDelete: "cascade" }),
  stepId: text("step_id").references(() => steps.id, { onDelete: "set null" }),
  start: text("start").notNull(),
  end: text("end").notNull(),
  status: text("status", { enum: ["planned", "done", "missed", "cancelled"] })
    .notNull()
    .default("planned"),
  reviewedAt: text("reviewed_at"),
});

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
