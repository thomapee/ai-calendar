import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError } from "../../actions";
import { folderOf } from "../../courses";
import type { Changes } from "../../store";
import {
  type ConfirmSubmit,
  createTronClassSubmit,
  formatCheckResult,
  type TronClass,
  type TronClassCheck,
} from "../../tronclass";
import { aiChanges, appTool } from "./define";

export type TronClassToolDeps = {
  tronclass: Pick<
    TronClass,
    "overview" | "course" | "downloadFile" | "submitHomework"
  > & {
    /** 重新整理作業 (`main/tronclass/check.ts`). */
    check: TronClassCheck;
  };
  store: Changes;
  defaultRoot: () => string;
  /** Shows the 確認繳交 card; a hand-in is sent only when the student presses it. */
  confirmSubmit: ConfirmSubmit;
};

/**
 * The AI's tools for reading the student's university TronClass platform, downloading
 * materials or assignment attachments straight into AI日曆 folders, and handing in a 作業's 產出
 * through the same 繳交到 TronClass as the button.
 */
export function tronclassTools(deps: TronClassToolDeps): ToolDefinition[] {
  return [
    appTool({
      name: "tronclass_overview",
      label: APP_TOOL_LABELS.tronclass_overview!,
      description: "TronClass courses (allSemesters: past too) or todos.",
      params: z.object({
        what: z.enum(["courses", "todos"]).default("courses"),
        allSemesters: z.boolean().optional(),
      }),
      run: ({ what, allSemesters }, ctx) =>
        deps.tronclass.overview(what, { allSemesters, signal: ctx?.signal }),
    }),
    appTool({
      name: "tronclass_course",
      label: APP_TOOL_LABELS.tronclass_course!,
      description: "TronClass course section; activity needs activityId.",
      params: z.object({
        courseId: z.number(),
        section: z.enum([
          "summary",
          "homeworks",
          "materials",
          "bulletins",
          "exams",
          "scores",
          "activity",
        ]),
        activityId: z.number().optional(),
      }),
      run: ({ courseId, section, activityId }, ctx) =>
        deps.tronclass.course(courseId, section, {
          activityId,
          signal: ctx?.signal,
        }),
    }),
    appTool({
      name: "tronclass_download",
      label: APP_TOOL_LABELS.tronclass_download!,
      description:
        "Save uploads[].id to a course's 教材 or assignment's 附件 (local targetId).",
      params: z.object({
        uploadId: z.number(),
        target: z.enum(["教材", "附件"]),
        targetId: z.string(),
        fileName: z.string().optional(),
        isReference: z.boolean().optional(),
      }),
      run: async (
        { uploadId, target, targetId, fileName, isReference },
        ctx,
      ) => {
        const destDir = folderOf(
          deps.store.data,
          deps.defaultRoot(),
          target,
          targetId,
        );
        if (!destDir)
          throw new ActionError(
            target === "教材"
              ? "找不到這個課程，請先確認本地課程 id"
              : "找不到這個作業，請先確認本地作業 id",
          );
        const saved = await deps.tronclass.downloadFile({
          uploadId,
          isReference,
          destDir,
          fileName,
          readOnly: target === "教材",
          signal: ctx?.signal,
        });
        return `已下載到${target}：${saved.name}（${saved.path}）`;
      },
    }),
    appTool({
      name: "tronclass_check",
      label: APP_TOOL_LABELS.tronclass_check!,
      description: "Sync TronClass into the app; returns changes.",
      params: z.object({}),
      run: async (_args, ctx) =>
        formatCheckResult(await deps.tronclass.check(ctx?.signal)),
    }),
    appTool({
      name: "tronclass_submit",
      label: APP_TOOL_LABELS.tronclass_submit!,
      description: "Hand in a linked assignment's 產出 files (names).",
      params: z.object({
        assignmentId: z.string(),
        files: z.array(z.string()),
        comment: z.string().optional(),
      }),
      run: ({ assignmentId, files, comment }, ctx) =>
        createTronClassSubmit({
          tronclass: deps.tronclass,
          store: aiChanges(deps.store),
          defaultRoot: deps.defaultRoot(),
          confirm: deps.confirmSubmit,
        })({ assignmentId, files, comment: comment ?? "" }, ctx?.signal),
    }),
  ];
}
