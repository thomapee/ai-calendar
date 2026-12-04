import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError, BAD_INPUT } from "../../actions";
import { folderOf } from "../../courses";
import type { Changes } from "../../store";
import {
  alreadyThere,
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
      name: "tronclass_read",
      label: APP_TOOL_LABELS.tronclass_read!,
      description:
        "TronClass. No courseId: courses (allSemesters: past too) or section todos. courseId: that section; activity needs activityId.",
      params: z.object({
        courseId: z.number().optional(),
        section: z
          .enum([
            "todos",
            "summary",
            "homeworks",
            "materials",
            "bulletins",
            "exams",
            "scores",
            "activity",
          ])
          .optional(),
        activityId: z.number().optional(),
        allSemesters: z.boolean().optional(),
      }),
      run: ({ courseId, section, activityId, allSemesters }, ctx) => {
        const signal = ctx?.signal;
        if (courseId === undefined)
          return deps.tronclass.overview(
            section === "todos" ? "todos" : "courses",
            { allSemesters, signal },
          );
        if (!section || section === "todos") throw new ActionError(BAD_INPUT);
        return deps.tronclass.course(courseId, section, { activityId, signal });
      },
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
        // As with the 下載 buttons, a file the folder already holds is not fetched again.
        if (
          fileName &&
          (await alreadyThere(destDir, {
            id: uploadId,
            name: fileName,
            size: null,
          }))
        )
          return `${target}裡已經有這個檔案：${fileName}（${destDir}）`;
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
      description:
        "Hand in a linked assignment's 產出 files (names). The student decides on a 確認繳交 card in the chat; a hand-in cannot be undone.",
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
