import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import type { EventInput } from "../../shared/types";
import { Store } from "../store";

// Each test file removes the folders it made, so runs do not pile up in the temp folder.
const made: string[] = [];
afterAll(async () => {
  await Promise.all(
    made.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

export async function openTempStore(): Promise<Store> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "actions-"));
  made.push(dir);
  return (await Store.open(path.join(dir, "data.json"))).store;
}

export const input: EventInput = {
  title: "讀書",
  categoryId: null,
  notes: "",
  date: "2026-11-18",
  start: "14:00",
  end: "16:00",
  repeat: null,
};
