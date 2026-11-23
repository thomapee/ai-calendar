import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { dataSchema } from "../../shared/schema";
import type { Data } from "../../shared/types";
import { writeAtomic } from "./atomic";
import { defaultData } from "./defaults";
import { migrate } from "./migrate";

const HISTORY_LIMIT = 50;

type Entry = { label: string; data: Data };

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** The app's data file: kept in memory, saved whole on every change, with undo and redo. */
export class Store {
  #file: string;
  #data: Data;
  #past: Entry[] = [];
  #future: Entry[] = [];
  #listeners = new Set<(data: Readonly<Data>) => void>();
  /** Mutations run one at a time, in the order they were asked for. */
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(file: string, data: Data) {
    this.#file = file;
    this.#data = data;
  }

  /**
   * Opens the data file. A missing file starts from defaults. A file that cannot be read as
   * current data is moved aside as `data.broken-<timestamp>.json` before starting fresh, so the
   * only copy is never overwritten; `recovered` is that copy's path.
   */
  static async open(
    file: string,
    now: () => Date = () => new Date(),
  ): Promise<{ store: Store; recovered: string | null }> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      return { store: new Store(file, defaultData()), recovered: null };
    }
    let raw: unknown = undefined;
    try {
      raw = JSON.parse(text);
    } catch {
      // Unparseable: handled as invalid below.
    }
    const data = migrate(raw);
    if (data) return { store: new Store(file, data), recovered: null };

    const { dir, name } = path.parse(file);
    const aside = path.join(dir, `${name}.broken-${stamp(now())}.json`);
    await rename(file, aside);
    return { store: new Store(file, defaultData()), recovered: aside };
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

  undo(): Promise<string | null> {
    return this.#serial(() => this.#step(this.#past, this.#future));
  }

  redo(): Promise<string | null> {
    return this.#serial(() => this.#step(this.#future, this.#past));
  }

  /** Restores the newest entry of `from`; the entry leaves `from` only once saved. */
  async #step(from: Entry[], to: Entry[]): Promise<string | null> {
    const entry = from.at(-1);
    if (!entry) return null;
    const previous = await this.#commit(entry.data);
    from.pop();
    to.push({ label: entry.label, data: previous });
    this.#notify();
    return entry.label;
  }

  /** Saves `next` and makes it current; returns the state it replaced. */
  async #commit(next: Data): Promise<Data> {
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
