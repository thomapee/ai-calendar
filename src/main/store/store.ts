import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { fileStamp } from "../../shared/calendar";
import { DEFAULT_MODEL } from "../../shared/agent";
import { dataSchema, modelSchema } from "../../shared/schema";
import type { Data } from "../../shared/types";
import { writeAtomic } from "./atomic";
import { defaultData } from "./defaults";

const HISTORY_LIMIT = 50;

/** The format version of data read from disk; this app writes 6. */
function versionOf(raw: unknown): number | null {
  const version = (raw as { version?: unknown } | null)?.version;
  return typeof version === "number" ? version : null;
}

type Version5 = { settings?: { ai?: { model?: unknown; thinking?: unknown } } };

/**
 * Version 5 had 類別 and colours, which version 6 dropped, any Gemini model, and 思考程度 關.
 * The rest reads as version 6: the schema leaves the dropped fields out, another model becomes
 * Hydrogen and 關 becomes 低, the lowest both models take. A version 5 app then refuses the file
 * instead of setting it aside as broken.
 */
function fromVersion5(raw: unknown): unknown {
  if (versionOf(raw) !== 5) return raw;
  const v5 = raw as Version5;
  const ai = v5.settings?.ai;
  return {
    ...v5,
    version: 6,
    ...(v5.settings &&
      ai && {
        settings: {
          ...v5.settings,
          ai: {
            ...ai,
            model: modelSchema.safeParse(ai.model).success
              ? ai.model
              : DEFAULT_MODEL,
            thinking: ai.thinking === "off" ? "low" : ai.thinking,
          },
        },
      }),
  };
}

type Entry = { label: string; data: Data };

/**
 * Runs before an undo or redo is saved, with the data now and the data it brings back; what it
 * throws refuses the step. It returns what puts its own work back, should the save then fail.
 */
export type StepPrepare = (
  current: Readonly<Data>,
  target: Readonly<Data>,
) => Promise<() => Promise<void>>;

/** The app's data file: kept in memory, saved whole on every change, with undo and redo. */
export class Store {
  #file: string;
  #data: Data;
  #past: Entry[] = [];
  #future: Entry[] = [];
  #listeners = new Set<(data: Readonly<Data>) => void>();
  /** Mutations run one at a time, in the order they were asked for. */
  #queue: Promise<unknown> = Promise.resolve();
  #closed = false;

  private constructor(file: string, data: Data) {
    this.#file = file;
    this.#data = data;
  }

  /**
   * Opens the data file. A missing file starts from defaults. A file written by a newer app is
   * refused and left as it is. A file that cannot be read as current data is moved aside as
   * `data.broken-<timestamp>.json` before starting fresh, so the only copy is never overwritten;
   * `recovered` is that copy's path, and `older` whether it was an earlier app's format.
   */
  static async open(
    file: string,
    now: () => Date = () => new Date(),
  ): Promise<{ store: Store; recovered: string | null; older: boolean }> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      return {
        store: new Store(file, defaultData()),
        recovered: null,
        older: false,
      };
    }
    let raw: unknown = undefined;
    try {
      raw = JSON.parse(text);
    } catch {
      // Unparseable: handled as invalid below.
    }
    const parsed = dataSchema.safeParse(fromVersion5(raw));
    if (parsed.success)
      return {
        store: new Store(file, parsed.data),
        recovered: null,
        older: false,
      };
    const version = versionOf(raw);
    if (version !== null && version > 6)
      throw new Error("資料檔是較新版本的 AI日曆 寫的，請安裝最新版再開啟。");

    const { dir, name } = path.parse(file);
    const aside = path.join(dir, `${name}.broken-${fileStamp(now())}.json`);
    await rename(file, aside);
    return {
      store: new Store(file, defaultData()),
      recovered: aside,
      older: version !== null && version < 5,
    };
  }

  get data(): Readonly<Data> {
    return this.#data;
  }

  canUndo(): boolean {
    return this.#past.length > 0;
  }

  canRedo(): boolean {
    return this.#future.length > 0;
  }

  onChange(cb: (data: Readonly<Data>) => void): () => void {
    this.#listeners.add(cb);
    return () => this.#listeners.delete(cb);
  }

  #serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Applies a change to a copy, validates and saves it, then records one undo entry. `fn` runs
   * when the change's turn comes, on the data every earlier change left, so it must look up,
   * validate and compute there; whatever it throws rejects the change and saves nothing. The
   * promise resolves to what `fn` returns (a new id, say). `label` may be a function of that
   * result, for a name only `fn` knows (the title of what it deleted).
   */
  change<T = void>(
    label: string | ((result: T) => string),
    fn: (draft: Data) => T,
  ): Promise<T> {
    return this.#serial(async () => {
      const draft = structuredClone(this.#data);
      const result = fn(draft);
      const next = dataSchema.parse(draft);
      const previous = await this.#commit(next);
      this.#past.push({
        label: typeof label === "function" ? label(result) : label,
        data: previous,
      });
      if (this.#past.length > HISTORY_LIMIT) this.#past.shift();
      this.#future = [];
      this.#notify();
      return result;
    });
  }

  /** Saves a change to the settings, which undo and redo leave as they are. */
  set(fn: (draft: Data) => void): Promise<void> {
    return this.#serial(async () => {
      const draft = structuredClone(this.#data);
      fn(draft);
      await this.#commit(dataSchema.parse(draft));
      this.#notify();
    });
  }

  undo(prepare?: StepPrepare): Promise<string | null> {
    return this.#serial(() => this.#step(this.#past, this.#future, prepare));
  }

  redo(prepare?: StepPrepare): Promise<string | null> {
    return this.#serial(() => this.#step(this.#future, this.#past, prepare));
  }

  /** Restores the newest entry of `from`; the entry leaves `from` only once saved. */
  async #step(
    from: Entry[],
    to: Entry[],
    prepare?: StepPrepare,
  ): Promise<string | null> {
    const entry = from.at(-1);
    if (!entry) return null;
    const target = { ...entry.data, settings: this.#data.settings };
    const putBack = await prepare?.(this.#data, target);
    let previous: Data;
    try {
      previous = await this.#commit(target);
    } catch (err) {
      await putBack?.();
      throw err;
    }
    from.pop();
    to.push({ label: entry.label, data: previous });
    this.#notify();
    return entry.label;
  }

  /**
   * Waits for the changes already asked for, then refuses any other: the data file is about to
   * be deleted (清空所有資料), and nothing may write it again.
   */
  close(): Promise<void> {
    return this.#serial(() => {
      this.#closed = true;
      return Promise.resolve();
    });
  }

  /** Saves `next` and makes it current; returns the state it replaced. */
  async #commit(next: Data): Promise<Data> {
    if (this.#closed) throw new Error("The store is closed");
    await writeAtomic(this.#file, JSON.stringify(next, null, 2));
    const previous = this.#data;
    this.#data = next;
    return previous;
  }

  #notify(): void {
    for (const cb of this.#listeners) cb(this.#data);
  }
}

/** What actions need from the store: the data and a way to change it. */
export type Changes = Pick<Store, "data" | "change">;

/** What settings need from the store: a save that undo leaves alone. */
export type Settings = Pick<Store, "set">;
