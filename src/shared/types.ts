import type { z } from "zod";
import type {
  aiSettingsSchema,
  assignmentSchema,
  categorySchema,
  courseSchema,
  dataSchema,
  eventInputSchema,
  eventSchema,
  repeatSchema,
  scopeSchema,
  settingsPatchSchema,
  settingsSchema,
  thinkingSchema,
  tronClassSyncSchema,
  writtenSchema,
} from "./schema";

/* The data's shapes, defined once as the zod schemas that check them. */
export type Category = z.infer<typeof categorySchema>;
export type Repeat = z.infer<typeof repeatSchema>;
export type CalendarEvent = z.infer<typeof eventSchema>;
export type Course = z.infer<typeof courseSchema>;
export type Assignment = z.infer<typeof assignmentSchema>;
/** Pi's thinking levels offered in 設定: 關 / 低 / 中 / 高. */
export type ThinkingLevel = z.infer<typeof thinkingSchema>;
export type AiSettings = z.infer<typeof aiSettingsSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Written = z.infer<typeof writtenSchema>;
export type TronClassSync = z.infer<typeof tronClassSyncSchema>;
export type Data = z.infer<typeof dataSchema>;
/** What the student (or the AI) supplies to create or edit a 行程. */
export type EventInput = z.infer<typeof eventInputSchema>;
/** Which part of a repeating 行程 an edit applies to. */
export type Scope = z.infer<typeof scopeSchema>;
/** The week options the student can change in 設定. */
export type WeekSettingsPatch = z.infer<typeof settingsPatchSchema>;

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

/** A folder's top level. */
export type FileListing = {
  folder: string;
  files: FileEntry[];
};
