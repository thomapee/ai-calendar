import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import type { TronClassDownloadResult } from "../../../shared/tronclass";
import type { Changes } from "../../store";
import {
  type ConfirmSubmit,
  createTronClassSubmit,
  formatCheckResult,
  type TronClass,
  type TronClassCheck,
  type TronClassDownload,
} from "../../tronclass";
import { fullId, fullIdOf } from "./codes";
import { aiChanges, appTool } from "./define";

export type TronClassToolDeps = {
  tronclass: Pick<TronClass, "submitHomework"> & {
    /** 重新整理作業 (`main/tronclass/check.ts`). */
    check: TronClassCheck;
    /** 下載所有資料 and 下載教材 (`main/tronclass/download.ts`). */
    download: TronClassDownload;
  };
  store: Changes;
  defaultRoot: () => string;
  /** Shows the 確認繳交 card; a hand-in is sent only when the student presses it. */
  confirmSubmit: ConfirmSubmit;
};

/** A download's result as text for the AI. */
function formatDownload(r: TronClassDownloadResult): string {
  const lines = [
    r.files.length
      ? `已下載：${r.files.map((f) => `${f.course}／${f.name}`).join("、")}`
      : "沒有新的檔案，資料夾裡已經都有了。",
    r.skipped.length
      ? `留在 TronClass 沒下載（影音或超過 200 MB）：${r.skipped.map((f) => `${f.course}／${f.name}`).join("、")}`
      : "",
    ...r.errors.map((e) => `${e.course}：${e.message}`),
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * The AI's TronClass tools: the same 重新整理作業, 下載 and 繳交到 TronClass as the student's
 * buttons, so the AI does with TronClass exactly what the student can.
 */
export function tronclassTools(deps: TronClassToolDeps): ToolDefinition[] {
  return [
    appTool({
      name: "tronclass_check",
      label: APP_TOOL_LABELS.tronclass_check!,
      description:
        "Sync TronClass courses and 作業 into the app; returns changes.",
      params: z.object({}),
      run: async (_args, ctx) =>
        formatCheckResult(await deps.tronclass.check(ctx?.signal)),
    }),
    appTool({
      name: "tronclass_download",
      label: APP_TOOL_LABELS.tronclass_download!,
      description:
        "Download TronClass files the folders lack: courseId gets that course's 教材; none, every course's 教材 and 作業 附件.",
      params: z.object({ courseId: z.string().optional() }),
      run: async ({ courseId }, ctx) =>
        formatDownload(
          await deps.tronclass.download(
            courseId
              ? {
                  courseId: fullIdOf(
                    deps.store.data,
                    courseId,
                    ["course"],
                    true,
                  )!,
                }
              : "all",
            ctx?.signal,
          ),
        ),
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
        })(
          {
            assignmentId: fullId(deps.store.data, assignmentId, ["assignment"]),
            files,
            comment: comment ?? "",
          },
          ctx?.signal,
        ),
    }),
  ];
}
