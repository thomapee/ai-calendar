import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { FileRestoreSummary } from "../../shared/agent";
import { insideAny } from "./guard";

/** A file larger than this is not copied before the AI changes it, so it cannot be restored. */
export const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;
/** Above this, a conversation's oldest turns lose their snapshots. */
export const MAX_CONVERSATION_BYTES = 200 * 1024 * 1024;

/** One file as it was before a turn first changed it. */
type Snapshot = {
  path: string;
  /** `kept`: its bytes are in `blob`, in the turn's folder. */
  before: "absent" | "kept" | "too-large";
  blob?: string;
  size: number;
  /** SHA-256 of the file after the AI's last write in the turn; null when there was no file. */
  after: string | null;
};
/** A turn: one student message (its entry id) and the AI's work on it. */
type Turn = { id: string; files: Snapshot[] };
type Manifest = { turns: Turn[] };

/** What to keep of a file about to be written, from its `stat` (null when it is not there). */
export function snapshotPlan(
  info: { isFile(): boolean; size: number } | null,
): "absent" | "copy" | "too-large" | "skip" {
  if (!info) return "absent";
  if (!info.isFile()) return "skip";
  return info.size > MAX_SNAPSHOT_BYTES ? "too-large" : "copy";
}

const keyOf = (p: string) => path.resolve(p).toLowerCase();

/** A folder with more files than this is not watched for what PowerShell creates. */
export const MAX_WATCHED_FILES = 20_000;

/** Folders of tools and caches, not of the student's work, which are left out of the watch. */
const UNWATCHED = new Set([
  "node_modules",
  ".git",
  "__pycache__",
  ".venv",
  "venv",
]);

/**
 * Every file under `root` but in `skip` folders (each course's 教材) and tool folders, keyed by
 * lower-case path; null when there are more than `MAX_WATCHED_FILES`.
 */
export async function listFiles(
  root: string,
  skip: readonly string[],
): Promise<Map<string, string> | null> {
  const skipped = new Set(skip.map(keyOf));
  const files = new Map<string, string>();
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!UNWATCHED.has(e.name.toLowerCase()) && !skipped.has(keyOf(full)))
          stack.push(full);
      } else if (e.isFile()) {
        files.set(keyOf(full), full);
        if (files.size > MAX_WATCHED_FILES) return null;
      }
    }
  }
  return files;
}

/** Ids become folder names, so only plain ones (Pi's are hex and UUIDs). */
function safe(id: string): string {
  if (!/^[\w-]{1,100}$/.test(id)) throw new Error(`bad id: ${id}`);
  return id;
}

async function hashOf(file: string): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file))
      hash.update(chunk as Buffer);
    return hash.digest("hex");
  } catch {
    return null;
  }
}

/**
 * File checkpoints, as in Claude Code: before the AI's file tools change a file, its bytes (or
 * that it did not exist) are kept once per turn, under `dir/<conversation>/<turn>/`, listed in
 * `dir/<conversation>/manifest.json`; the files a PowerShell command creates are noted as new.
 * Restoring puts back what a range of turns changed.
 */
export function createCheckpoints(deps: {
  dir: string;
  /** Sends a file to the Recycle Bin (`shell.trashItem`). */
  trashItem: (fullPath: string) => Promise<void>;
}) {
  const manifests = new Map<string, Manifest>();
  let queue: Promise<unknown> = Promise.resolve();
  /** Manifest changes run one at a time; tool calls may run side by side. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  const folder = (conv: string) => path.join(deps.dir, safe(conv));
  const manifestFile = (conv: string) =>
    path.join(folder(conv), "manifest.json");

  async function load(conv: string): Promise<Manifest> {
    let m = manifests.get(conv);
    if (!m) {
      try {
        m = JSON.parse(await readFile(manifestFile(conv), "utf8")) as Manifest;
      } catch {
        m = { turns: [] };
      }
      manifests.set(conv, m);
    }
    return m;
  }

  async function save(conv: string, m: Manifest): Promise<void> {
    await mkdir(folder(conv), { recursive: true });
    await writeFile(manifestFile(conv), JSON.stringify(m), "utf8");
  }

  async function drop(conv: string, m: Manifest, ids: ReadonlySet<string>) {
    m.turns = m.turns.filter((t) => !ids.has(t.id));
    for (const id of ids)
      await rm(path.join(folder(conv), safe(id)), {
        recursive: true,
        force: true,
      });
  }

  async function snapshot(conv: string, turnId: string, file: string) {
    const m = await load(conv);
    let turn = m.turns.find((t) => t.id === turnId);
    if (turn?.files.some((f) => keyOf(f.path) === keyOf(file))) return;
    const plan = snapshotPlan(await stat(file).catch(() => null));
    if (plan === "skip") return;
    if (!turn) m.turns.push((turn = { id: turnId, files: [] }));
    const entry: Snapshot = {
      path: file,
      before: "absent",
      size: 0,
      after: null,
    };
    if (plan === "too-large") entry.before = "too-large";
    else if (plan === "copy") {
      const dir = path.join(folder(conv), safe(turnId));
      await mkdir(dir, { recursive: true });
      entry.blob = `${turn.files.length}.bin`;
      await copyFile(file, path.join(dir, entry.blob));
      entry.before = "kept";
      entry.size = (await stat(path.join(dir, entry.blob))).size;
    }
    turn.files.push(entry);
    // Oldest turns go first when the conversation's snapshots grow too large; never this one.
    const total = () =>
      m.turns.reduce((n, t) => n + t.files.reduce((k, f) => k + f.size, 0), 0);
    while (total() > MAX_CONVERSATION_BYTES && m.turns[0] !== turn)
      await drop(conv, m, new Set([m.turns[0]!.id]));
    await save(conv, m);
  }

  async function recordAfter(conv: string, turnId: string, file: string) {
    const m = await load(conv);
    const entry = m.turns
      .find((t) => t.id === turnId)
      ?.files.find((f) => keyOf(f.path) === keyOf(file));
    if (!entry) return;
    entry.after = await hashOf(file);
    await save(conv, m);
  }

  return {
    /** Runs the AI's `write` of `file` in a turn, keeping the file's earlier state first. */
    async track(
      conv: string,
      turnId: string,
      file: string,
      write: () => Promise<void>,
    ): Promise<void> {
      // A failed snapshot leaves the file unrestorable; it never stops the AI's write.
      await serial(() => snapshot(conv, turnId, file)).catch(() => undefined);
      try {
        await write();
      } finally {
        await serial(() => recordAfter(conv, turnId, file)).catch(
          () => undefined,
        );
      }
    },

    /**
     * After a PowerShell command of the turn: each file it `created` is noted as new (restoring
     * sends it to the Recycle Bin), and the files the turn already changed are hashed again, so a
     * command that edits the AI's own file does not make it look changed by someone else.
     */
    shellRan: (
      conv: string,
      turnId: string,
      created: readonly string[],
    ): Promise<void> =>
      serial(async () => {
        const m = await load(conv);
        let turn = m.turns.find((t) => t.id === turnId);
        if (!turn && created.length === 0) return;
        if (!turn) m.turns.push((turn = { id: turnId, files: [] }));
        for (const f of turn.files) f.after = await hashOf(f.path);
        for (const file of created)
          if (!turn.files.some((f) => keyOf(f.path) === keyOf(file)))
            turn.files.push({
              path: file,
              before: "absent",
              size: 0,
              after: await hashOf(file),
            });
        await save(conv, m);
      }).catch(() => undefined),

    /** The turns that have a file to restore. */
    turns: (conv: string): Promise<Set<string>> =>
      serial(async () => {
        const m = await load(conv);
        return new Set(
          m.turns
            .filter((t) => t.files.some((f) => f.before !== "too-large"))
            .map((t) => t.id),
        );
      }),

    /**
     * Puts back every file the turns `turnIds` changed (a turn and the later ones on its branch,
     * oldest first): each file to its state before the first of them, a new one to the Recycle
     * Bin. A file changed since the AI's last write, one inside `materialDirs`, or one too large to
     * have been kept, is left as it is. The restored turns' snapshots are then dropped, but for a
     * file that could not be written, which stays restorable.
     */
    restore: (
      conv: string,
      turnIds: readonly string[],
      materialDirs: readonly string[],
    ): Promise<FileRestoreSummary> =>
      serial(async () => {
        const m = await load(conv);
        const files = new Map<
          string,
          { turn: string; first: Snapshot; last: Snapshot }
        >();
        for (const id of turnIds)
          for (const f of m.turns.find((t) => t.id === id)?.files ?? []) {
            const seen = files.get(keyOf(f.path));
            if (seen) seen.last = f;
            else files.set(keyOf(f.path), { turn: id, first: f, last: f });
          }
        const summary: FileRestoreSummary = { restored: [], skipped: [] };
        /** Files that could not be written (open in Word, say): kept to be tried again. */
        const retry = new Set<string>();
        const skip = (p: string, reason: string) =>
          summary.skipped.push({ path: p, reason });
        for (const { turn, first, last } of files.values()) {
          const p = first.path;
          if (insideAny(p, materialDirs)) skip(p, "教材不能修改");
          else if (first.before === "too-large")
            skip(p, "檔案超過 50 MB，沒有留下備份");
          else if ((await hashOf(p)) !== last.after)
            skip(p, "AI 改過之後又被修改過，保留現在的內容");
          else
            try {
              if (first.before === "kept") {
                const bytes = await readFile(
                  path.join(folder(conv), safe(turn), first.blob!),
                );
                await mkdir(path.dirname(p), { recursive: true });
                await writeFile(p, bytes);
                summary.restored.push(p);
              } else if (last.after !== null) {
                await deps.trashItem(p);
                summary.restored.push(p);
              }
            } catch {
              retry.add(keyOf(p));
              skip(
                p,
                "無法還原，檔案可能正被其他程式開著；關掉後可以再還原一次",
              );
            }
        }
        const done = new Set(turnIds);
        for (const t of m.turns) {
          if (!done.has(t.id)) continue;
          for (const f of t.files)
            if (f.blob && !retry.has(keyOf(f.path)))
              await rm(path.join(folder(conv), safe(t.id), f.blob), {
                force: true,
              });
          t.files = t.files.filter((f) => retry.has(keyOf(f.path)));
          if (t.files.length > 0) done.delete(t.id);
        }
        await drop(conv, m, done);
        await save(conv, m);
        return summary;
      }),

    /** Removes a conversation's snapshots, for when the conversation is deleted. */
    remove: (conv: string): Promise<void> =>
      serial(async () => {
        manifests.delete(conv);
        await rm(folder(conv), { recursive: true, force: true });
      }),
  };
}

export type Checkpoints = ReturnType<typeof createCheckpoints>;
