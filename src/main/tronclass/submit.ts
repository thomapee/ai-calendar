import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { tronClassSubmitSchema } from "../../shared/schema";
import type { SubmitRequest } from "../../shared/agent";
import type { TronClassSubmitInput } from "../../shared/tronclass";
import { ActionError } from "../actions";
import { folderOf } from "../courses";
import type { Changes } from "../store";
import type { TronClass } from "./client";
import { MAX_DOWNLOAD_BYTES } from "./format";

/** Undo takes back only the 已繳交 mark: what TronClass received stays there. */
const LABEL = "標成已繳交";
const OUTSIDE = "只能繳交這份作業「產出」資料夾裡的檔案";

/** Each named file as a real file directly inside `dir` (links that lead out are refused). */
async function outputs(dir: string, names: readonly string[]) {
  let realDir: string;
  try {
    realDir = await realpath(dir);
  } catch {
    throw new ActionError("找不到這份作業的「產出」資料夾");
  }
  const files: { path: string; name: string; size: number }[] = [];
  for (const name of names) {
    let real: string;
    try {
      real = await realpath(path.join(dir, name));
    } catch {
      throw new ActionError(`找不到檔案：${name}`);
    }
    const rel = path.relative(realDir, real);
    const info = await stat(real);
    if (
      !rel ||
      rel === ".." ||
      rel.includes(path.sep) ||
      path.isAbsolute(rel) ||
      !info.isFile()
    )
      throw new ActionError(OUTSIDE);
    if (info.size > MAX_DOWNLOAD_BYTES)
      throw new ActionError(`${name} 超過 200 MB，請直接在 TronClass 網站繳交`);
    files.push({ path: real, name, size: info.size });
  }
  return files;
}

/** Asks the student about a checked hand-in; resolves true on 確認繳交. */
export type ConfirmSubmit = (
  request: Omit<SubmitRequest, "id">,
  signal?: AbortSignal,
) => Promise<boolean>;

/**
 * 繳交到 TronClass: hands in files from a linked 作業's 產出 (only those, by name) with an
 * optional comment, then marks the 作業 已繳交 as one undo entry. The button (IPC) and the AI's
 * `tronclass_submit` both call this; the AI's passes `confirm`, so nothing is sent until the
 * student agrees.
 */
export function createTronClassSubmit({
  tronclass,
  store,
  defaultRoot,
  confirm,
}: {
  tronclass: Pick<TronClass, "submitHomework">;
  store: Changes;
  defaultRoot: string;
  confirm?: ConfirmSubmit;
}) {
  return async (
    input: TronClassSubmitInput,
    signal?: AbortSignal,
  ): Promise<string> => {
    // The AI's call comes here unchecked: file names only, and something to hand in.
    const checked = tronClassSubmitSchema.safeParse(input);
    if (!checked.success)
      throw new ActionError("要繳交「產出」資料夾裡的檔名，或寫一段留言");
    const { assignmentId, files, comment } = checked.data;
    const a = store.data.assignments.find((x) => x.id === assignmentId);
    if (!a) throw new ActionError("找不到這個作業");
    if (a.tronclassId === undefined)
      throw new ActionError(
        "這份作業沒有連結到 TronClass，請先按「重新整理作業」",
      );
    const dir = folderOf(store.data, defaultRoot, "產出", assignmentId);
    if (!dir) throw new ActionError("找不到這個作業");
    const chosen = await outputs(dir, files);
    const course = store.data.courses.find((c) => c.id === a.courseId);
    if (
      confirm &&
      !(await confirm(
        {
          course: course?.name ?? "",
          assignment: a.title,
          files: chosen.map((f) => f.name),
          comment: comment.trim(),
        },
        signal,
      ))
    )
      throw new ActionError("學生沒有按「確認繳交」，沒有繳交");
    await tronclass.submitHomework({
      activityId: a.tronclassId,
      files: chosen,
      comment: comment.trim(),
      signal,
    });
    await store.change(LABEL, (d) => {
      const x = d.assignments.find((y) => y.id === assignmentId);
      if (x) x.status = "已繳交";
    });
    return chosen.length
      ? `已繳交到 TronClass：${chosen.map((f) => f.name).join("、")}`
      : "已繳交到 TronClass（只有留言）";
  };
}

export type TronClassSubmit = ReturnType<typeof createTronClassSubmit>;
