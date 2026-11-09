// @vitest-environment node
import rawSeed from "../../../../eval/agent/seed.json";
import { callTool } from "../../../../eval/agent/reference-stub.mjs";
import { openDb } from "../../db/client";
import { seedFromG0, type G0Seed } from "../g0-seed";
import type { Tool } from "../protocol";
import { tools } from "../tools";

const seed = rawSeed as unknown as G0Seed;
const ctx = { tz: "Asia/Taipei", now: Date.parse(seed.now) };
const db = openDb(":memory:");
seedFromG0(db, seed);

function ours(name: string, args: Record<string, unknown>): unknown {
  const tool = tools.find((t) => t.name === name) as Tool<unknown>;
  return JSON.parse(
    JSON.stringify(tool.run(db, tool.input.parse(args), ctx)),
  ) as unknown;
}

function stub(name: string, args: Record<string, unknown>): unknown {
  const res = callTool(name, args) as {
    isError?: boolean;
    content: { text: string }[];
  };
  expect(res.isError).toBeUndefined();
  const out = JSON.parse(res.content[0]?.text ?? "null") as {
    days?: Record<string, { start: string }[]>[];
  };
  // The stub lists a day's entries in seed order; ours are chronological.
  for (const day of out.days ?? [])
    for (const key of ["classes", "commitments", "importedEvents", "blocks"])
      day[key]?.sort((a, b) => a.start.localeCompare(b.start));
  return out;
}

/** The field names of a value: object keys recursively, arrays merged by element. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) {
    const merged: Record<string, unknown> = {};
    for (const el of v) {
      const s = shape(el);
      if (s && typeof s === "object") Object.assign(merged, s);
    }
    return v.length === 0 ? "empty" : [merged];
  }
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, shape(x)]),
    );
  }
  return "leaf";
}

const CALLS: [string, Record<string, unknown>][] = [
  ["get_week", { from: "2026-11-12" }],
  ["get_week", { from: "2026-11-09", to: "2026-11-22" }],
  ["list_inbox", {}],
  ["list_inbox", { kind: "exam" }],
  ["list_inbox", { course: "微積分" }],
  ["get_item", { itemId: "itm_calc4" }],
  ["get_item", { itemId: "itm_pho_exam" }],
  ["find_free_slots", { from: "2026-11-12", to: "2026-11-18" }],
  [
    "find_free_slots",
    { from: "2026-11-12", to: "2026-11-18", itemId: "itm_lit", minMinutes: 60 },
  ],
];

describe("G0 contract: read tools match the reference stub", () => {
  it.each(CALLS)("%s %j has the stub's field names", (name, args) => {
    expect(shape(ours(name, args))).toEqual(shape(stub(name, args)));
  });

  it.each(CALLS)("%s %j returns the stub's data", (name, args) => {
    expect(ours(name, args)).toEqual(stub(name, args));
  });

  it("registers every read tool under the stub's names", () => {
    const names = tools.map((t) => t.name);
    for (const n of [
      "get_today",
      "get_week",
      "list_inbox",
      "get_item",
      "find_free_slots",
    ]) {
      expect(names).toContain(n);
    }
  });
});
