import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  downloadKey,
  type TronClassDownloadInput,
  type TronClassDownloadProgress,
  type TronClassDownloadResult,
} from "../../shared/tronclass";
import { ActionError } from "../actions";
import { folderOf, type Disk } from "../courses";
import type { Changes } from "../store";
import type { TronClass } from "./client";
import { MAX_DOWNLOAD_BYTES, sanitizeDownloadName } from "./format";
import { mapLimit } from "./limit";
import { parseCourseFiles, type RemoteUpload } from "./sync";

export type TronClassDownload = (
  input: TronClassDownloadInput,
  signal?: AbortSignal,
) => Promise<TronClassDownloadResult>;

type Wanted = {
  upload: RemoteUpload;
  kind: "教材" | "附件";
  /** The local 課程 (教材) or 作業 (附件) id. */
  targetId: string;
  course: string;
};

type Outcome = { name: string } | { error: string };

/** Video, audio and files over the size limit stay on TronClass. */
const skipped = (u: RemoteUpload): boolean =>
  u.media || (u.size !== null && u.size > MAX_DOWNLOAD_BYTES);

/**
 * Whether `destDir` already holds this upload: a file under the name a download gives it, or that
 * name with ` (2)`, ` (3)`… (another upload of that name came first), of TronClass's size when it
 * gave one.
 */
async function alreadyThere(
  destDir: string,
  upload: { id: number; name: string; size: number | null },
): Promise<boolean> {
  const name = sanitizeDownloadName(upload.name, `tronclass-${upload.id}`);
  const { name: base, ext } = path.parse(name.toLowerCase());
  const ours = (file: string) => {
    const f = file.toLowerCase();
    if (f.length < base.length + ext.length) return false;
    if (!f.startsWith(base) || !f.endsWith(ext)) return false;
    const mid = f.slice(base.length, f.length - ext.length);
    return mid === "" || /^ \(\d+\)$/.test(mid);
  };
  const files = await readdir(destDir).catch(() => []);
  for (const file of files.filter(ours)) {
    const s = await stat(path.join(destDir, file)).catch(() => null);
    if (s?.isFile() && (upload.size === null || s.size === upload.size))
      return true;
  }
  return false;
}

/**
 * 下載所有資料 (every course's 教材 and 作業 attachments) and 下載教材 (one course's): the files
 * TronClass has for linked 課程 and 作業 that their folders lack. Several may run at once; one file asked for twice is fetched once.
 */
export function createTronClassDownload({
  tronclass,
  store,
  disk,
  onProgress,
}: {
  tronclass: Pick<TronClass, "courseFiles" | "downloadFile">;
  store: Changes;
  disk: Disk;
  /** How many of the missing files each running 下載 has fetched. */
  onProgress?: (progress: TronClassDownloadProgress) => void;
}): TronClassDownload {
  // Downloads under way, by upload and folder, so a second run waits for the first.
  const running = new Map<string, Promise<Outcome>>();

  function fetchOne(w: Wanted, destDir: string, signal?: AbortSignal) {
    const key = `${w.upload.id}\n${destDir}`;
    let job = running.get(key);
    if (!job) {
      job = (async (): Promise<Outcome> => {
        if (await alreadyThere(destDir, w.upload)) return { name: "" };
        try {
          const saved = await tronclass.downloadFile({
            uploadId: w.upload.id,
            isReference: w.upload.isReference,
            destDir,
            fileName: w.upload.name,
            readOnly: w.kind === "教材",
            signal,
          });
          return { name: saved.name };
        } catch (err) {
          if (signal?.aborted) throw err;
          const why = err instanceof ActionError ? err.message : "下載失敗";
          return { error: `${w.upload.name}：${why}` };
        }
      })().finally(() => running.delete(key));
      running.set(key, job);
    }
    return job;
  }

  return async (input, signal) => {
    const courses = store.data.courses.filter(
      (c) =>
        c.tronclassId !== undefined &&
        (input === "all" || c.id === input.courseId),
    );
    if (input !== "all" && courses.length === 0)
      throw new ActionError("這門課沒有連結 TronClass，請先按「重新整理作業」");
    const withAttachments = input === "all";
    const errors: TronClassDownloadResult["errors"] = [];

    const wanted = (
      await mapLimit(courses, 4, async (c): Promise<Wanted[]> => {
        let files;
        try {
          files = parseCourseFiles(
            await tronclass.courseFiles(c.tronclassId!, signal),
          );
        } catch (err) {
          if (signal?.aborted) throw err;
          errors.push({
            course: c.name,
            message: err instanceof ActionError ? err.message : "讀取失敗",
          });
          return [];
        }
        const out: Wanted[] = [];
        for (const upload of files.materials)
          out.push({ upload, kind: "教材", targetId: c.id, course: c.name });
        if (withAttachments)
          for (const a of store.data.assignments) {
            const uploads =
              a.courseId === c.id && a.tronclassId !== undefined
                ? files.homeworks.get(a.tronclassId)
                : undefined;
            for (const upload of uploads ?? [])
              out.push({
                upload,
                kind: "附件",
                targetId: a.id,
                course: c.name,
              });
          }
        return out;
      })
    ).flat();

    const seen = new Set<string>();
    const wantedHere = wanted.flatMap((w) => {
      const destDir = folderOf(
        store.data,
        disk.defaultRoot,
        w.kind,
        w.targetId,
      );
      const key = `${w.upload.id}\n${destDir}`;
      if (!destDir || skipped(w.upload) || seen.has(key)) return [];
      seen.add(key);
      return [{ w, destDir }];
    });

    // Only the files the folders lack count.
    const todo = (
      await Promise.all(
        wantedHere.map(async (t) =>
          (await alreadyThere(t.destDir, t.w.upload)) ? [] : [t],
        ),
      )
    ).flat();
    const key = downloadKey(input);
    const total = todo.length;
    let done = 0;
    onProgress?.({ key, done, total });
    const outcomes = await mapLimit(todo, 3, async ({ w, destDir }) => {
      const outcome = await fetchOne(w, destDir, signal);
      onProgress?.({ key, done: ++done, total });
      return outcome;
    });
    const files = outcomes.flatMap((o, i) =>
      "name" in o && o.name !== ""
        ? [{ course: todo[i]!.w.course, name: o.name }]
        : [],
    );
    for (const [i, o] of outcomes.entries())
      if ("error" in o)
        errors.push({ course: todo[i]!.w.course, message: o.error });
    return { files, errors };
  };
}
