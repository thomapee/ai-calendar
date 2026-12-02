import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createCheckpoints,
  listFiles,
  MAX_SNAPSHOT_BYTES,
  snapshotPlan,
} from "./checkpoints";

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "checkpoints-"));
  const ws = path.join(dir, "ws");
  await mkdir(ws, { recursive: true });
  const trashed: string[] = [];
  const checkpoints = createCheckpoints({
    dir: path.join(dir, "checkpoints"),
    trashItem: async (p) => {
      trashed.push(p);
      await rm(p);
    },
  });
  /** What the AI's write tool does: the write goes through `track`. */
  const write = (turn: string, file: string, text: string) =>
    checkpoints.track("c1", turn, file, () => writeFile(file, text, "utf8"));
  return { dir, ws, trashed, checkpoints, write };
}

const read = (p: string) => readFile(p, "utf8");

describe("snapshotPlan", () => {
  it("copies a file, notes a missing one and refuses one over 50 MB", () => {
    const file = (size: number) => ({ isFile: () => true, size });
    expect(snapshotPlan(null)).toBe("absent");
    expect(snapshotPlan(file(10))).toBe("copy");
    expect(snapshotPlan(file(MAX_SNAPSHOT_BYTES))).toBe("copy");
    expect(snapshotPlan(file(MAX_SNAPSHOT_BYTES + 1))).toBe("too-large");
    expect(snapshotPlan({ isFile: () => false, size: 0 })).toBe("skip");
  });
});

describe("file checkpoints", () => {
  it("keeps a file's state once per turn and restores edited and created files across turns", async () => {
    const { ws, trashed, checkpoints, write } = await setup();
    const a = path.join(ws, "報告.md");
    const b = path.join(ws, "新", "b.md");
    const c = path.join(ws, "c.md");
    await writeFile(a, "原文", "utf8");

    await write("t1", a, "第一版");
    await write("t1", a, "第一版改"); // same turn: the state before t1 stays
    await mkdir(path.dirname(b), { recursive: true });
    await write("t1", b, "新檔");
    await write("t2", a, "第二版");
    await write("t2", c, "又一個");
    expect(await checkpoints.turns("c1")).toEqual(new Set(["t1", "t2"]));

    // From t2 on: t1's work stays.
    const later = await checkpoints.restore("c1", ["t2"], []);
    expect(later).toEqual({ restored: [a, c], skipped: [] });
    expect(await read(a)).toBe("第一版改");
    expect(existsSync(c)).toBe(false);
    expect(trashed).toEqual([c]);
    expect(await checkpoints.turns("c1")).toEqual(new Set(["t1"]));

    // From t1 on: back to before the AI.
    const all = await checkpoints.restore("c1", ["t1"], []);
    expect(all.restored.sort()).toEqual([a, b].sort());
    expect(await read(a)).toBe("原文");
    expect(existsSync(b)).toBe(false);
    expect(await checkpoints.turns("c1")).toEqual(new Set());
  });

  it("keeps a file that could not be restored, so it can be tried again", async () => {
    const { dir, ws } = await setup();
    let locked = true;
    const checkpoints = createCheckpoints({
      dir: path.join(dir, "checkpoints"),
      trashItem: async (p) => {
        if (locked) throw new Error("EBUSY");
        await rm(p);
      },
    });
    const a = path.join(ws, "a.md");
    const b = path.join(ws, "b.md");
    await writeFile(a, "原文", "utf8");
    await checkpoints.track("c1", "t1", a, () => writeFile(a, "改", "utf8"));
    await checkpoints.track("c1", "t1", b, () => writeFile(b, "新", "utf8"));

    const first = await checkpoints.restore("c1", ["t1"], []);
    expect(first.restored).toEqual([a]);
    expect(first.skipped.map((s) => s.path)).toEqual([b]);
    expect(await checkpoints.turns("c1")).toEqual(new Set(["t1"]));

    locked = false;
    const again = await checkpoints.restore("c1", ["t1"], []);
    expect(again).toEqual({ restored: [b], skipped: [] });
    expect(existsSync(b)).toBe(false);
    expect(await read(a)).toBe("原文");
    expect(await checkpoints.turns("c1")).toEqual(new Set());
  });

  it("sends the files PowerShell created to the Recycle Bin and keeps up with its edits", async () => {
    const { ws, trashed, checkpoints, write } = await setup();
    const report = path.join(ws, "報告.md");
    const made = path.join(ws, "產出", "圖.png");
    await writeFile(report, "原文", "utf8");
    await write("t1", report, "AI 寫的");
    // A PowerShell command of the same turn edits the report and makes a picture.
    await writeFile(report, "PowerShell 改的", "utf8");
    await mkdir(path.dirname(made), { recursive: true });
    await writeFile(made, "png", "utf8");
    await checkpoints.shellRan("c1", "t1", [made]);
    // One of a later turn creates nothing: that turn has nothing to restore.
    await checkpoints.shellRan("c1", "t2", []);
    expect(await checkpoints.turns("c1")).toEqual(new Set(["t1"]));

    const summary = await checkpoints.restore("c1", ["t1"], []);
    expect(summary).toEqual({ restored: [report, made], skipped: [] });
    expect(await read(report)).toBe("原文");
    expect(trashed).toEqual([made]);
  });

  it("lists a folder's files but 教材 and tool folders, and gives up on a huge one", async () => {
    const { ws } = await setup();
    const materials = path.join(ws, "微積分", "教材");
    await mkdir(materials, { recursive: true });
    await mkdir(path.join(ws, "程式", "node_modules"), { recursive: true });
    await writeFile(path.join(ws, "a.md"), "a", "utf8");
    await writeFile(path.join(materials, "講義.pdf"), "x", "utf8");
    await writeFile(path.join(ws, "程式", "node_modules", "x.js"), "x", "utf8");
    await writeFile(path.join(ws, "程式", "main.py"), "x", "utf8");
    const files = await listFiles(ws, [materials]);
    expect([...(files?.values() ?? [])].sort()).toEqual(
      [path.join(ws, "a.md"), path.join(ws, "程式", "main.py")].sort(),
    );
  });

  it("skips a file the student changed after the AI, and never writes in 教材", async () => {
    const { ws, checkpoints, write } = await setup();
    const a = path.join(ws, "a.md");
    const m = path.join(ws, "微積分", "教材", "講義.md");
    await writeFile(a, "原文", "utf8");
    await mkdir(path.dirname(m), { recursive: true });
    await writeFile(m, "講義", "utf8");
    await write("t1", a, "AI 寫的");
    await write("t1", m, "AI 改的"); // as if the guard had let it through
    await writeFile(a, "學生改的", "utf8");

    const summary = await checkpoints.restore("c1", ["t1"], [path.dirname(m)]);
    expect(summary.restored).toEqual([]);
    expect(summary.skipped.map((s) => s.path)).toEqual([a, m]);
    expect(await read(a)).toBe("學生改的");
    expect(await read(m)).toBe("AI 改的");
  });
});
