import { asc, eq } from "drizzle-orm";
import { formatDue } from "@/lib/time";
import type { Db } from "../db/client";
import { courses, items, steps } from "../db/schema";

/** The planner-ui plugin's limit; longer prompts are cut at the notes. */
const MAX_PROMPT_LENGTH = 8000;
const MAX_FOLDER_LENGTH = 60;
const KIND_WORDS = { assignment: "作業", exam: "考試", other: "事項" } as const;

export type PromptItem = {
  kind: keyof typeof KIND_WORDS;
  title: string;
  courseName: string | null;
  due: string | null;
  notes: string | null;
  steps: Array<{
    title: string;
    minutes: number;
    status: "todo" | "done" | "dropped";
  }>;
};

/**
 * A course name usable as one Windows folder name, or null: no reserved or control
 * characters, no bidi or zero-width marks, no trailing dot or space, no device name.
 */
export function courseFolderName(name: string): string | null {
  const clean = (s: string) =>
    s
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "")
      .replace(/[​-‏‪-‮⁦-⁩﻿]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/, "");
  let folder = clean(name.normalize("NFC"));
  folder = clean([...folder].slice(0, MAX_FOLDER_LENGTH).join(""));
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(folder))
    folder = `${folder}_`;
  return folder === "" ? null : folder;
}

/**
 * The 「交給 AI 代理」 prompt: title, course, due, the folder (relative to the session's workspace,
 * AI日曆工作區), then the open and done steps and the notes, which are the parts a cut at
 * 8,000 characters may shorten.
 */
export function buildItemPrompt(item: PromptItem, tz: string): string {
  const lines = [`請幫我處理這項${KIND_WORDS[item.kind]}：${item.title}`];
  if (item.courseName) lines.push(`課程：${item.courseName}`);
  if (item.due) lines.push(`截止：${formatDue(Date.parse(item.due), tz)}`);
  const folder = item.courseName ? courseFolderName(item.courseName) : null;
  lines.push(
    folder
      ? `請把檔案放在工作區裡的「${folder}」資料夾（例如 ${folder}/大綱.md）。`
      : "請把檔案放在工作區裡。",
  );
  const shown = item.steps.filter((s) => s.status !== "dropped");
  if (shown.length > 0) {
    lines.push("步驟：");
    for (const s of shown)
      lines.push(
        `- ${s.title}（${s.minutes} 分鐘${s.status === "done" ? "，已完成" : ""}）`,
      );
  }
  if (item.notes) lines.push("備註：", item.notes);
  const prompt = lines.join("\n");
  if (prompt.length <= MAX_PROMPT_LENGTH) return prompt;
  let cut = MAX_PROMPT_LENGTH - 1;
  // Never keep the high half of a surrogate pair without its low half.
  const last = prompt.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  return `${prompt.slice(0, cut)}…`;
}

/** The prompt for one item (any status), or null when it does not exist. */
export function itemPrompt(db: Db, itemId: string, tz: string): string | null {
  const row = db
    .select({ item: items, courseName: courses.name })
    .from(items)
    .leftJoin(courses, eq(items.courseId, courses.id))
    .where(eq(items.id, itemId))
    .get();
  if (!row) return null;
  const itemSteps = db
    .select({
      title: steps.title,
      minutes: steps.minutes,
      status: steps.status,
    })
    .from(steps)
    .where(eq(steps.itemId, itemId))
    .orderBy(asc(steps.position))
    .all();
  return buildItemPrompt(
    {
      kind: row.item.kind,
      title: row.item.title,
      courseName: row.courseName,
      due: row.item.due,
      notes: row.item.notes,
      steps: itemSteps,
    },
    tz,
  );
}
