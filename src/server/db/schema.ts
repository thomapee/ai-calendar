import {
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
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
  /** When the student acknowledged the AI 代理 privacy notice; null until then. */
  agentNoticeAckAt: text("agent_notice_ack_at"),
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

export const calendarSources = sqliteTable("calendar_sources", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  kind: text("kind", { enum: ["ics_file", "ics_url"] }).notNull(),
  role: text("role", { enum: ["busy", "deadlines"] }).notNull(),
  url: text("url"),
  lastRefreshed: text("last_refreshed"),
  lastError: text("last_error"),
  createdAt: text("created_at").notNull(),
});

export const importedEvents = sqliteTable(
  "imported_events",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id")
      .notNull()
      .references(() => calendarSources.id, { onDelete: "cascade" }),
    eventKey: text("event_key").notNull(),
    title: text("title").notNull(),
    start: text("start").notNull(),
    end: text("end").notNull(),
    allDay: integer("all_day", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [unique().on(t.sourceId, t.eventKey)],
);

export const items = sqliteTable(
  "items",
  {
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
    sourceId: text("source_id").references(() => calendarSources.id, {
      onDelete: "set null",
    }),
    eventKey: text("event_key"),
    editedFields: text("edited_fields").notNull().default("[]"),
    sourceRemoved: integer("source_removed", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  (t) => [unique().on(t.sourceId, t.eventKey)],
);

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
  /** The last status change; the agent tab's change stamp reads the newest one. */
  updatedAt: text("updated_at"),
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

export type DraftSource =
  | { text: string }
  | { image: { mediaType: string; base64: string } }
  | { agent: true }
  | null;

export const drafts = sqliteTable("drafts", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["item", "timetable", "split"] }).notNull(),
  itemId: text("item_id").references(() => items.id, { onDelete: "cascade" }),
  payload: text("payload").notNull(),
  source: text("source"),
  status: text("status", { enum: ["pending", "confirmed", "discarded"] })
    .notNull()
    .default("pending"),
  createdAt: text("created_at").notNull(),
});

export const aiUsage = sqliteTable("ai_usage", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["capture", "split", "agent"] }).notNull(),
  promptTokens: integer("prompt_tokens"),
  cacheHitTokens: integer("cache_hit_tokens"),
  outputTokens: integer("output_tokens"),
  latencyMs: integer("latency_ms").notNull(),
  attempts: integer("attempts").notNull(),
  error: text("error"),
  createdAt: text("created_at").notNull(),
});

/** Agent change sets; `changes` and `conflicts` are JSON. Only applying one changes the calendar. */
export const previews = sqliteTable("previews", {
  id: text("id").primaryKey(),
  summary: text("summary").notNull(),
  changes: text("changes").notNull(),
  baseRevision: integer("base_revision").notNull(),
  conflicts: text("conflicts").notNull(),
  status: text("status", {
    enum: ["pending", "applied", "cancelled", "stale"],
  })
    .notNull()
    .default("pending"),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
});
