import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { EventInput, Scope } from "../../shared/types";
import { Store, type Changes } from "../store";
import { scheduleAssignments } from "./assignments";
import { addEvents, deleteEvents } from "./events";

export async function openTempStore(): Promise<Store> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "actions-"));
  return (await Store.open(path.join(dir, "data.json"))).store;
}

export const input: EventInput = {
  title: "讀書",
  notes: "",
  date: "2026-11-18",
  start: "14:00",
  end: "16:00",
  repeat: null,
};

/** One 讀書時段 for a 作業; resolves to its id. */
export const schedule = (
  store: Changes,
  assignmentId: string,
  input: { date: string; start: string; end?: string },
) =>
  scheduleAssignments(store, [{ assignmentId, ...input }]).then(
    (ids) => ids[0]!,
  );

/** One 行程; resolves to its id. */
export const addEvent = (store: Changes, event: EventInput) =>
  addEvents(store, [event]).then((ids) => ids[0]!);

export const deleteEvent = (store: Changes, id: string, scope: Scope) =>
  deleteEvents(store, [{ id, scope }]);
