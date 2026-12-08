import type { Data } from "../../../shared/types";
import { ActionError } from "../../actions";

/*
 * The model sees every 課程, 作業 and 行程 by a short start of its id instead of the whole
 * UUID: a UUID is some twenty tokens, sent again in every list, and a long string the model
 * must copy back exactly. The tools take a short id, the whole one, or the item's name, so the
 * model need not look an item up before changing it; they find it here. A lookup also takes a
 * part of a name.
 */

/** The fewest characters a short id has. */
const MIN = 4;
/** Items named in a refusal that a name stands for several. */
const MAX_NAMED = 10;

const bare = (id: string) => id.replace(/-/g, "").toLowerCase();

function allIds(data: Readonly<Data>): string[] {
  return [...data.courses, ...data.assignments, ...data.events].map(
    (x) => x.id,
  );
}

const cache = new WeakMap<object, Map<string, string>>();

/** Characters two strings share at their start. */
function shared(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Every id's short id: its shortest start, of at least `MIN` characters, no other id shares. */
function shortIds(data: Readonly<Data>): Map<string, string> {
  const known = cache.get(data);
  if (known) return known;
  const sorted = allIds(data)
    .map((id) => ({ id, key: bare(id) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const map = new Map<string, string>();
  sorted.forEach(({ id, key }, i) => {
    const before = i > 0 ? shared(key, sorted[i - 1]!.key) : 0;
    const after = i < sorted.length - 1 ? shared(key, sorted[i + 1]!.key) : 0;
    map.set(id, key.slice(0, Math.max(MIN, before + 1, after + 1)));
  });
  cache.set(data, map);
  return map;
}

/** The short id the model sees for `id`. */
export function shortId(data: Readonly<Data>, id: string): string {
  return shortIds(data).get(id) ?? id;
}

export type Kind = "course" | "assignment" | "event";
const ALL: readonly Kind[] = ["course", "assignment", "event"];

type Item = { id: string; kind: Kind; name: string; label: string };

function itemsOf(data: Readonly<Data>, kinds: readonly Kind[]): Item[] {
  const items: Item[] = [];
  if (kinds.includes("course"))
    for (const c of data.courses)
      items.push({
        id: c.id,
        kind: "course",
        name: c.name,
        label: `課程「${c.name}」`,
      });
  if (kinds.includes("assignment"))
    for (const a of data.assignments)
      items.push({
        id: a.id,
        kind: "assignment",
        name: a.title,
        label: `作業「${a.title}」`,
      });
  if (kinds.includes("event"))
    for (const e of data.events)
      items.push({
        id: e.id,
        kind: "event",
        name: e.title,
        label: `行程「${e.title}」${e.date} ${e.start}`,
      });
  return items;
}

/** "作業「A」（id: 1a2b）、行程「B」…", for a refusal. */
function named(data: Readonly<Data>, items: Item[]): string {
  return `${items
    .slice(0, MAX_NAMED)
    .map((i) => `${i.label}（id: ${shortId(data, i.id)}）`)
    .join("、")}${items.length > MAX_NAMED ? "…" : ""}`;
}

/**
 * The id of the item of `kinds` that `given` stands for: its id, its name, or a start of its id,
 * tried in that order. Several items for one of them are refused with each one's short id, so
 * the next call can name one; nothing comes back as given, for the action to say what it did not
 * find. A part of a name is taken only by a lookup (`loose`): a change by one would land on
 * whatever item still holds those words, after the one meant was deleted or renamed; a change is
 * refused with the items that hold them instead, for the model to pick by id.
 */
export function fullId(
  data: Readonly<Data>,
  given: string,
  kinds: readonly Kind[] = ALL,
  loose = false,
): string {
  const want = given.trim();
  const items = itemsOf(data, kinds);
  if (items.some((i) => i.id === want)) return want;
  const low = want.toLowerCase();
  const key = bare(want);
  const tries: ((i: Item) => boolean)[] = [
    (i) => i.name.trim().toLowerCase() === low,
    (i) =>
      key.length >= MIN &&
      /^[0-9a-f]+$/.test(key) &&
      bare(i.id).startsWith(key),
  ];
  for (const test of tries) {
    const found = items.filter(test);
    if (found.length === 1) return found[0]!.id;
    if (found.length > 1)
      throw new ActionError(
        `「${given}」對到不只一個：${named(data, found)}。請用其中一個的 id`,
      );
  }
  const holding =
    low === "" ? [] : items.filter((i) => i.name.toLowerCase().includes(low));
  if (loose && holding.length === 1) return holding[0]!.id;
  if (loose && holding.length > 1)
    throw new ActionError(
      `「${given}」對到不只一個：${named(data, holding)}。請用其中一個的 id`,
    );
  if (holding.length > 0)
    throw new ActionError(
      `沒有名稱就是「${given}」的項目。名稱含有它的：${named(data, holding)}。確定是要改的那個，就用它的 id`,
    );
  return want;
}

/** `fullId` for an optional id. */
export function fullIdOf(
  data: Readonly<Data>,
  given: string | undefined,
  kinds?: readonly Kind[],
  loose?: boolean,
): string | undefined {
  return given === undefined ? undefined : fullId(data, given, kinds, loose);
}

/** Which kind an id is of, if any. */
export function kindOf(data: Readonly<Data>, id: string): Kind | null {
  if (data.courses.some((c) => c.id === id)) return "course";
  if (data.assignments.some((a) => a.id === id)) return "assignment";
  if (data.events.some((e) => e.id === id)) return "event";
  return null;
}
