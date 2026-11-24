import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { ActionError } from "../../actions";
import { folderOf } from "../../courses";
import type { Store } from "../../store";
import {
  formatCheckResult,
  type TronClass,
  type TronClassCheck,
} from "../../tronclass";
import { appTool } from "./define";

export type TronClassToolDeps = {
  tronclass: Pick<TronClass, "overview" | "course" | "downloadFile"> & {
    /** 檢查 TronClass (`main/tronclass/check.ts`). */
    check: TronClassCheck;
  };
  store: Pick<Store, "data">;
  defaultRoot: () => string;
};

/**
 * The AI's tools for reading the student's university TronClass platform and downloading
 * materials or assignment attachments straight into AI日曆 folders.
 */
export function tronclassTools(deps: TronClassToolDeps): ToolDefinition[] {
  return [
    appTool({
      name: "tronclass_overview",
      label: APP_TOOL_LABELS.tronclass_overview!,
      description:
        "TronClass courses (active by default; allSemesters for past) or todos.",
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
      description:
        "Read one TronClass course: summary, homeworks, materials, bulletins, exams, scores, or activity (with activityId).",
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
        "Download a TronClass file (uploadId) to a course's 教材 or an assignment's 附件 (targetId = local id).",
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
      description:
        "Import TronClass courses, assignments, new files and notices into the app; returns what changed.",
      params: z.object({}),
      run: async (_args, ctx) =>
        formatCheckResult(await deps.tronclass.check(ctx?.signal)),
    }),
  ];
}
