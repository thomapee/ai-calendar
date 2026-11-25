export type Category = { id: string; name: string; color: string };

/** Weekly repeat; `skip` lists occurrence dates left out of the series. */
export type Repeat = { until: string | null; skip: string[] };

export type CalendarEvent = {
  id: string;
  title: string;
  categoryId: string | null;
  notes: string;
  /** "YYYY-MM-DD"; for a repeat, the first occurrence. */
  date: string;
  /** "HH:MM" local wall-clock time. */
  start: string;
  end: string;
  repeat: Repeat | null;
  courseId: string | null;
  assignmentId: string | null;
  stepId: string | null;
};

export type Course = {
  id: string;
  name: string;
  color: string;
  folder: string;
  /** The TronClass course this 課程 is linked to by 檢查 TronClass. */
  tronclassId?: number;
};

export type Step = {
  id: string;
  title: string;
  minutes: number | null;
  done: boolean;
};

export type Assignment = {
  id: string;
  courseId: string;
  title: string;
  /** "YYYY-MM-DDTHH:MM" or null. */
  due: string | null;
  description: string;
  status: "未完成" | "已繳交";
  folder: string;
  steps: Step[];
  /** The TronClass homework activity this 作業 was imported from. */
  tronclassId?: number;
};

/** Pi's thinking levels offered in 設定: 關 / 低 / 中 / 高. */
export type ThinkingLevel = "off" | "low" | "medium" | "high";

export type AiSettings = {
  provider: string;
  model: string;
  systemPrompt: string | null;
  thinking: ThinkingLevel;
};

export type Settings = {
  weekStartsOn: 0 | 1;
  dayStart: string;
  dayEnd: string;
  slotMinutes: 15 | 30 | 60;
  ai: AiSettings;
  workspaceRoot: string | null;
};

/** What 檢查 TronClass last wrote into a 作業, so the student's own edits can be told apart. */
export type Written = {
  title: string;
  due: string | null;
  description: string;
  /** Whether 已繳交 was set (or seen), so it is set only once. */
  submitted: boolean;
};

/**
 * What 檢查 TronClass brought in, kept in the data so 復原 undoes it with the 課程, 作業 and 行程
 * it created: TronClass course ids ever linked (a deleted 課程 is not re-created), homework ids →
 * what was last written (a deleted 作業 is not re-added), and course ids whose class times were
 * put on the calendar (deleted class 行程 are not re-added).
 */
export type TronClassSync = {
  courses: number[];
  homeworks: Record<string, Written>;
  scheduled: number[];
};

export type Data = {
  version: 4;
  categories: Category[];
  events: CalendarEvent[];
  courses: Course[];
  assignments: Assignment[];
  settings: Settings;
  tronclassSync: TronClassSync;
};

/** What the student (or the AI) supplies to create or edit a 行程. */
export type EventInput = Pick<
  CalendarEvent,
  "title" | "categoryId" | "notes" | "date" | "start" | "end"
> & { repeat: { until: string | null } | null };

/** Which part of a repeating 行程 an edit applies to. */
export type Scope =
  { mode: "single"; occurrenceDate: string } | { mode: "all" };

/** The week options the student can change in 設定. */
export type WeekSettingsPatch = Partial<
  Pick<Settings, "weekStartsOn" | "dayStart" | "dayEnd" | "slotMinutes">
>;

/** The file folders of a 課程 (教材) and of a 作業 (附件, 產出). */
export type FileKind = "教材" | "附件" | "產出";

/** Any folder the app keeps: a 課程's or 作業's own folder, or one of its file folders. */
export type FolderKind = "課程" | "作業" | FileKind;

export type FileEntry = {
  name: string;
  isFolder: boolean;
  size: number;
  /** ISO time of the last change. */
  modified: string;
};

/** A folder's top level; `missing` when the folder is not on disk. */
export type FileListing = {
  folder: string;
  missing: boolean;
  files: FileEntry[];
};
