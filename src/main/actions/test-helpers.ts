import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { EventInput } from "../../shared/types";
import { Store } from "../store";

export async function openTempStore(): Promise<Store> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "actions-"));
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
