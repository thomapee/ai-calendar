// @vitest-environment node
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentStamp } from "@/server/agent/stamp";
import { openDb, type Db } from "@/server/db/client";
import { createItem } from "@/server/planner/items";
import { updateSettings } from "@/server/planner/settings";
import { createPreview, REPLACED } from "@/server/previews/previews";

const { holder } = vi.hoisted((): { holder: { db: unknown } } => ({
  holder: { db: null },
}));
vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("@/server/db/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getDb: () => holder.db,
}));
vi.mock("./planner-shell", () => ({ PlannerShell: () => null }));
vi.mock("./item-form", () => ({ ItemForm: () => null }));

import { PlannerData } from "./planner-data";

const TZ = "Asia/Taipei";
const at = (date: string, time: string) => `${date}T${time}:00+08:00`;
const NOW = Date.parse(at("2026-11-08", "12:00"));

const day = { start: "08:00", end: "23:00" };
const allDays = {
  "1": day,
  "2": day,
  "3": day,
  "4": day,
  "5": day,
  "6": day,
  "7": day,
};

let db: Db;
let item: string;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db = openDb(":memory:");
  holder.db = db;
  updateSettings(db, {
    studyWindows: allDays,
    semesterStart: "2026-09-01",
    semesterEnd: "2027-01-15",
  });
  item = createItem(db, { kind: "other", title: "自由" });
});
afterEach(() => vi.useRealTimers());

function propose(summary = "加一段") {
  return createPreview(
    db,
    {
      summary,
      changes: [
        {
          op: "add",
          itemId: item,
          start: at("2026-11-12", "09:00"),
          end: at("2026-11-12", "10:00"),
        },
      ],
    },
    TZ,
    NOW,
  ).previewId;
}

/** The props PlannerData gives the shell. */
async function shellProps(search: Record<string, string>) {
  const main = (await PlannerData({
    searchParams: Promise.resolve(search),
  })) as ReactElement<{ children: ReactElement<Record<string, unknown>> }>;
  return main.props.children.props as {
    week: { weekStart: string };
    pendingPreview: { id: string; count: number } | null;
    agentStamp: string;
    preview: { id: string; summary: string } | null;
    previewError: string | null;
  };
}

describe("PlannerData preview", () => {
  it("has no preview and no banner when nothing is pending", async () => {
    const props = await shellProps({});
    expect(props.pendingPreview).toBeNull();
    expect(props.preview).toBeNull();
    expect(props.previewError).toBeNull();
  });

  it("offers the pending preview to the banner without opening it", async () => {
    const id = propose();
    const props = await shellProps({});
    expect(props.pendingPreview).toEqual({ id, count: 1 });
    expect(props.agentStamp).toBe(agentStamp(db).stamp);
    expect(props.preview).toBeNull();
    expect(props.week.weekStart).toBe("2026-11-02");
  });

  it("opens ?preview=<id> on the week of the first change", async () => {
    const id = propose();
    const props = await shellProps({ preview: id });
    expect(props.preview).toMatchObject({ id, summary: "加一段" });
    expect(props.week.weekStart).toBe("2026-11-09");
  });

  it("lets an explicit week win over the first change's week", async () => {
    const id = propose();
    const props = await shellProps({ preview: id, week: "2026-11-02" });
    expect(props.preview?.id).toBe(id);
    expect(props.week.weekStart).toBe("2026-11-02");
  });

  it("treats a repeated ?preview= as not found", async () => {
    const id = propose();
    const props = await shellProps({ preview: [id, id] } as never);
    expect(props.preview).toBeNull();
    expect(props.previewError).toBe("找不到這份變更");
  });

  it("shows an error for a preview that is not the pending one", async () => {
    const old = propose("舊的");
    propose("新的");
    expect((await shellProps({ preview: old })).previewError).toBe(REPLACED);
    const missing = await shellProps({ preview: "nope" });
    expect(missing.previewError).toBe("找不到這份變更");
    expect(missing.preview).toBeNull();
    expect(missing.week.weekStart).toBe("2026-11-02");
  });
});
