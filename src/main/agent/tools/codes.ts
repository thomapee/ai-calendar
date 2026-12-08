import type { Data } from "../../../shared/types";
import { ActionError } from "../../actions";

/*
 * The model sees every 課程, 作業 and 行程 by a short start of its id instead of the whole
 * UUID: a UUID is some twenty tokens, sent again in every list, and a long string the model
 * must copy back exactly. The tools take a short id, or the whole one, and look it up here.
 */

/** The fewest characters a short id has. */
const MIN = 4;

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

/**
 * The id a short id (or a whole one) the model gave stands for; one that stands for nothing
 * comes back as given, for the action to say what it did not find.
 */
export function fullId(data: Readonly<Data>, given: string): string {
  const ids = allIds(data);
  const exact = given.trim();
  if (ids.includes(exact)) return exact;
  const key = bare(exact);
  const found = key ? ids.filter((id) => bare(id).startsWith(key)) : [];
  if (found.length > 1)
    throw new ActionError(`id「${given}」不只對到一個項目，請用較長的 id`);
  return found[0] ?? exact;
}

/** `fullId` for an optional id. */
export function fullIdOf(
  data: Readonly<Data>,
  given: string | undefined,
): string | undefined {
  return given === undefined ? undefined : fullId(data, given);
}
