import { eq } from "drizzle-orm";
import { bumpRevision, type Db } from "../db/client";
import { settings, type StudyWindows } from "../db/schema";
import type { SettingsInput } from "./validation";

export type Settings = {
  semesterStart: string | null;
  semesterEnd: string | null;
  studyWindows: StudyWindows;
};

export function getSettings(db: Db): Settings {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (!row) throw new Error("settings row missing");
  return {
    semesterStart: row.semesterStart,
    semesterEnd: row.semesterEnd,
    studyWindows: JSON.parse(row.studyWindows) as StudyWindows,
  };
}

export function updateSettings(db: Db, input: SettingsInput): void {
  db.transaction((tx) => {
    tx.update(settings)
      .set({
        semesterStart: input.semesterStart,
        semesterEnd: input.semesterEnd,
        studyWindows: JSON.stringify(input.studyWindows),
      })
      .where(eq(settings.id, 1))
      .run();
    bumpRevision(tx);
  });
}
