import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { nextColor } from "../../shared/palette";
import { dataSchema } from "../../shared/schema";
import type { TronClassCheckResult } from "../../shared/tronclass";
import type { Data } from "../../shared/types";
import { ActionError, assignmentFolder, newFolder } from "../actions";
import { STOPPED } from "../browser";
import { folderOf, workspaceRoot, type Disk } from "../courses";
import { writeAtomic, type Changes } from "../store";
import type { TronClass } from "./client";
import { lookupMeetings, type Fetch } from "./ncue";
import {
  changesData,
  emptyBook,
  parseSnapshot,
  planSync,
  type SyncBook,
  type SyncPlan,
} from "./sync";

export type TronClassCheck = (
  signal?: AbortSignal,
) => Promise<TronClassCheckResult>;

const LABEL = "TronClass 同步";

const bookSchema = z.object({
  uploads: z.array(z.number()),
  notices: z.array(z.string()),
  sources: z.array(z.string()),
  // Kept here before data version 4; carried into `Data.tronclassSync` by the next check.
  courses: z.array(z.number()).optional(),
  homeworks: dataSchema.shape.tronclassSync.shape.homeworks.optional(),
  scheduled: z.array(z.number()).optional(),
});

type Book = z.infer<typeof bookSchema>;

/** The bookkeeping file; missing or unreadable as JSON starts over. */
async function readBook(file: string): Promise<Book> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyBook();
    throw err;
  }
  try {
    return bookSchema.parse(JSON.parse(text));
  } catch {
    return emptyBook();
  }
}

/** `d` with what an older bookkeeping file still holds added to its `tronclassSync`. */
function withOldBook(d: Data, book: Book): Data {
  const sync = d.tronclassSync;
  const add = (ids: number[], old: number[] = []) => [
    ...ids,
    ...old.filter((x) => !ids.includes(x)),
  ];
  const homeworks = { ...sync.homeworks };
  for (const [k, v] of Object.entries(book.homeworks ?? {})) homeworks[k] ??= v;
  return {
    ...d,
    tronclassSync: {
      courses: add(sync.courses, book.courses),
      homeworks,
      scheduled: add(sync.scheduled, book.scheduled),
    },
  };
}

/**
 * Whether `destDir` already holds this upload: a file with its exact name and, when TronClass
 * gave a size, that size.
 */
async function alreadyThere(
  destDir: string,
  upload: { name: string; size: number | null },
): Promise<boolean> {
  if (path.basename(upload.name) !== upload.name) return false;
  try {
    const s = await stat(path.join(destDir, upload.name));
    return s.isFile() && (upload.size === null || s.size === upload.size);
  } catch {
    return false;
  }
}

/** Applies a plan made on `d` itself: new 課程 and 作業 get a colour and a free folder name. */
function applyPlan(d: Data, plan: SyncPlan, disk: Disk): void {
  const root = workspaceRoot(d, disk.defaultRoot);
  for (const c of plan.newCourses) {
    d.courses.push({
      ...c,
      color: nextColor(d.courses.map((x) => x.color)),
      folder: newFolder(
        c.name,
        d.courses.map((x) => x.folder),
        disk.entries(root),
      ),
    });
  }
  for (const link of plan.links) {
    const c = d.courses.find((x) => x.id === link.courseId);
    if (c) c.tronclassId = link.tronclassId;
  }
  for (const { courseId, name } of plan.renames) {
    const c = d.courses.find((x) => x.id === courseId);
    if (!c) continue;
    // Class 行程 still named after the 課程 follow, as when the student renames it.
    for (const e of d.events)
      if (e.courseId === courseId && e.stepId === null && e.title === c.name)
        e.title = name;
    c.name = name;
  }
  d.tronclassSync = plan.sync;
  for (const a of plan.newAssignments) {
    d.assignments.push({
      ...a,
      folder: assignmentFolder(d, disk, a.courseId, a.title, null),
      steps: [],
    });
  }
  for (const { id, patch } of plan.updates) {
    const a = d.assignments.find((x) => x.id === id);
    if (!a) continue;
    // Step 行程 named 「作業：步驟」 follow a new title, as when the student renames it.
    const oldPrefix = `${a.title}：`;
    if (patch.title !== undefined)
      for (const e of d.events)
        if (e.assignmentId === id && e.title.startsWith(oldPrefix))
          e.title = `${patch.title}：${e.title.slice(oldPrefix.length)}`;
    Object.assign(a, patch);
  }
  d.events.push(...plan.newEvents);
  for (const { id, repeat } of plan.eventUpdates) {
    const e = d.events.find((x) => x.id === id);
    if (e) e.repeat = repeat;
  }
}

/**
 * 檢查 TronClass: brings the current semester's courses, 作業, files and notices into the app,
 * without AI. All 課程 and 作業 changes are one undo entry; files and bookkeeping are not undone.
 * A check asked for while one runs gets that one's result.
 */
export function createTronClassCheck({
  tronclass,
  store,
  disk,
  file,
  publicFetch = (url, init) => fetch(url, init),
}: {
  tronclass: Pick<TronClass, "snapshot" | "downloadFile">;
  store: Changes;
  disk: Disk;
  /** The bookkeeping file (`userData/tronclass-sync.json`). */
  file: string;
  /** For the school's public class-time query: a plain request, never with the TronClass session. */
  publicFetch?: Fetch;
}): TronClassCheck {
  let running: Promise<TronClassCheckResult> | null = null;

  async function run(signal?: AbortSignal): Promise<TronClassCheckResult> {
    const remote = parseSnapshot(await tronclass.snapshot(signal));
    const book = await readBook(file);
    // Class times are looked up one course at a time, only for courses about to be scheduled.
    const lookupErrors: TronClassCheckResult["errors"] = [];
    for (const { tronclassId, course, term } of planSync(
      remote,
      withOldBook(store.data, book),
      book,
    ).lookups) {
      const rc = remote.courses.find((c) => c.id === tronclassId)!;
      try {
        rc.meetings = await lookupMeetings(term, publicFetch, signal);
      } catch {
        if (signal?.aborted) throw new ActionError(STOPPED);
        lookupErrors.push({ course, message: "查不到上課時間" });
      }
    }
    let plan = planSync(remote, withOldBook(store.data, book), book);
    if (changesData(plan, store.data)) {
      // Planned again on the data the change gets, so nothing done meanwhile is lost.
      plan = await store.change(LABEL, (d) => {
        const p = planSync(remote, withOldBook(d, book), book);
        applyPlan(d, p, disk);
        return p;
      });
    }

    const uploads = new Set(book.uploads);
    // Saved after every file too, so a check cut short keeps what it fetched. Only what is not
    // app data: the older fields are in the data now.
    const save = () =>
      writeAtomic(
        file,
        JSON.stringify({
          uploads: [...uploads],
          notices: plan.book.notices,
          sources: plan.book.sources,
        } satisfies SyncBook),
      );
    const files: TronClassCheckResult["files"] = [];
    const errors = [...plan.errors, ...lookupErrors];
    try {
      for (const { upload, kind, targetId, course } of plan.downloads) {
        const destDir = folderOf(store.data, disk.defaultRoot, kind, targetId);
        if (!destDir) continue;
        // A file already there came from an earlier download that was not recorded.
        if (!(await alreadyThere(destDir, upload))) {
          try {
            const saved = await tronclass.downloadFile({
              uploadId: upload.id,
              isReference: upload.isReference,
              destDir,
              fileName: upload.name,
              readOnly: kind === "教材",
              signal,
            });
            files.push({ course, name: saved.name });
          } catch (err) {
            if (signal?.aborted) throw err;
            const why = err instanceof ActionError ? err.message : "下載失敗";
            errors.push({ course, message: `${upload.name}：${why}` });
            continue;
          }
        }
        uploads.add(upload.id);
        await save();
      }
    } finally {
      await save();
    }
    return { ...plan.summary, files, notices: plan.notices, errors };
  }

  return (signal) =>
    (running ??= run(signal).finally(() => {
      running = null;
    }));
}
