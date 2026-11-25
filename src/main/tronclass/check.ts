import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { nextColor } from "../../shared/palette";
import type {
  TronClassCheckResult,
  TronClassProgress,
} from "../../shared/tronclass";
import type { Data } from "../../shared/types";
import { ActionError, assignmentFolder, newFolder } from "../actions";
import { STOPPED } from "../browser";
import { folderName, folderOf, workspaceRoot, type Disk } from "../courses";
import { writeAtomic, type Changes } from "../store";
import type { TronClass } from "./client";
import { sanitizeDownloadName } from "./format";
import { mapLimit } from "./limit";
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

/** Ends a store change whose plan changes nothing, carrying that plan out. */
class Unchanged extends Error {
  constructor(readonly plan: SyncPlan) {
    super("unchanged");
  }
}

// An older file's other fields (uploads fetched, what data version 4 took over) are dropped.
const bookSchema = z.object({
  notices: z.array(z.string()),
  sources: z.array(z.string()),
}) satisfies z.ZodType<SyncBook>;

/** The bookkeeping file; missing or unreadable as JSON starts over. */
async function readBook(file: string): Promise<SyncBook> {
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
 * Applies a plan made on `d` itself: new 課程 and 作業 get a colour and a folder. A folder on disk
 * named as theirs would be and used by no other is taken as it is, so one deleted here and brought
 * back finds its files; otherwise the name is numbered.
 */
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
        folderName(c.name),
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
      folder: assignmentFolder(d, disk, a.courseId, a.title, null, true),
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
  onProgress,
}: {
  tronclass: Pick<TronClass, "snapshot" | "downloadFile">;
  store: Changes;
  disk: Disk;
  /** The bookkeeping file (`userData/tronclass-sync.json`). */
  file: string;
  /** For the school's public class-time query: a plain request, never with the TronClass session. */
  publicFetch?: Fetch;
  /** How far a running check is, whoever started it (the student or the AI). */
  onProgress?: (progress: TronClassProgress) => void;
}): TronClassCheck {
  let running: Promise<TronClassCheckResult> | null = null;

  async function run(signal?: AbortSignal): Promise<TronClassCheckResult> {
    const remote = parseSnapshot(
      await tronclass.snapshot(signal, (done, total) =>
        onProgress?.({ phase: "讀取", done, total }),
      ),
    );
    const book = await readBook(file);
    // Class times are looked up one course at a time, only for courses about to be scheduled,
    // which takes a plan of its own; only NCUE courses have a semester to look up.
    const lookupErrors: TronClassCheckResult["errors"] = [];
    const lookups = remote.courses.some((c) => c.term)
      ? planSync(remote, store.data, book).lookups
      : [];
    for (const { tronclassId, course, term } of lookups) {
      const rc = remote.courses.find((c) => c.id === tronclassId)!;
      try {
        rc.meetings = await lookupMeetings(term, publicFetch, signal);
      } catch {
        if (signal?.aborted) throw new ActionError(STOPPED);
        lookupErrors.push({ course, message: "查不到上課時間" });
      }
    }
    // Planned on the data the change gets, so nothing done meanwhile is lost; a plan that
    // changes nothing is thrown out of the change, which then saves nothing and records no entry.
    const plan = await store
      .change(LABEL, (d) => {
        const p = planSync(remote, d, book);
        if (!changesData(p, d)) throw new Unchanged(p);
        applyPlan(d, p, disk);
        return p;
      })
      .catch((err: unknown) => {
        if (err instanceof Unchanged) return err.plan;
        throw err;
      });

    await writeAtomic(file, JSON.stringify(plan.book));

    // The files are what is in the folders: only those missing are fetched, and counted.
    const missing = (
      await Promise.all(
        plan.downloads.map(async (d) => {
          const destDir = folderOf(
            store.data,
            disk.defaultRoot,
            d.kind,
            d.targetId,
          );
          return destDir && !(await alreadyThere(destDir, d.upload))
            ? [{ ...d, destDir }]
            : [];
        }),
      )
    ).flat();
    let done = 0;
    const total = missing.length;
    if (total > 0) onProgress?.({ phase: "下載", done, total });
    const outcomes = await mapLimit(
      missing,
      3,
      async ({ upload, kind, destDir, course }) => {
        let outcome:
          { file: { course: string; name: string } } | { error: string };
        try {
          const saved = await tronclass.downloadFile({
            uploadId: upload.id,
            isReference: upload.isReference,
            destDir,
            fileName: upload.name,
            readOnly: kind === "教材",
            signal,
          });
          outcome = { file: { course, name: saved.name } };
        } catch (err) {
          if (signal?.aborted) throw err;
          const why = err instanceof ActionError ? err.message : "下載失敗";
          outcome = { error: `${upload.name}：${why}` };
        }
        onProgress?.({ phase: "下載", done: ++done, total });
        return outcome;
      },
    );
    const files = outcomes.flatMap((o) => ("file" in o ? [o.file] : []));
    const errors = [
      ...plan.errors,
      ...lookupErrors,
      ...outcomes.flatMap((o, i) =>
        "error" in o ? [{ course: missing[i]!.course, message: o.error }] : [],
      ),
    ];
    return { ...plan.summary, files, notices: plan.notices, errors };
  }

  return (signal) =>
    (running ??= run(signal).finally(() => {
      running = null;
    }));
}
