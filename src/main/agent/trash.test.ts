import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanCheckpoints, cleanTrash } from "./trash";

test("cleanTrash removes batches older than 30 days and nothing else", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trash-"));
  const trash = path.join(root, "垃圾桶");
  const old = path.join(trash, "2026-11-01 090000");
  const recent = path.join(trash, "2026-11-20 090000");
  const other = path.join(trash, "我的");
  for (const dir of [old, recent, other]) {
    await mkdir(path.join(dir, "微積分"), { recursive: true });
    await writeFile(path.join(dir, "微積分", "a.txt"), "x");
  }
  await cleanTrash(root, new Date(2026, 11, 4, 12));
  expect(existsSync(old)).toBe(false);
  expect(existsSync(recent)).toBe(true);
  expect(existsSync(other)).toBe(true);
});

test("cleanTrash does nothing without a 垃圾桶", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trash-"));
  await expect(cleanTrash(root, new Date())).resolves.toBeUndefined();
});

test("cleanTrash removes a link the AI left in a batch, not what it points to", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trash-"));
  const outside = `${root}-外`;
  await mkdir(outside);
  await writeFile(path.join(outside, "keep.txt"), "x");
  const old = path.join(root, "垃圾桶", "2026-11-01 090000");
  await mkdir(old, { recursive: true });
  await symlink(outside, path.join(old, "link"), "junction");
  await cleanTrash(root, new Date(2026, 11, 4, 12));
  expect(existsSync(old)).toBe(false);
  expect(existsSync(path.join(outside, "keep.txt"))).toBe(true);
});

test("cleanTrash removes a read-only file, as 教材 removed with -Force stays", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trash-"));
  const old = path.join(root, "垃圾桶", "2026-11-01 090000");
  await mkdir(old, { recursive: true });
  await writeFile(path.join(old, "講義.pdf"), "x");
  await chmod(path.join(old, "講義.pdf"), 0o444);
  await cleanTrash(root, new Date(2026, 11, 4, 12));
  expect(existsSync(old)).toBe(false);
});

test("cleanCheckpoints removes the copies of conversations unchanged for 30 days", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "checkpoints-"));
  for (const [name, date] of [
    ["old", new Date(2026, 10, 1)],
    ["recent", new Date(2026, 10, 20)],
  ] as const) {
    await mkdir(path.join(dir, name, "turn"), { recursive: true });
    await writeFile(path.join(dir, name, "turn", "0.bin"), "x");
    const manifest = path.join(dir, name, "manifest.json");
    await writeFile(manifest, "{}");
    await utimes(manifest, date, date);
  }
  await cleanCheckpoints(dir, new Date(2026, 11, 4, 12));
  expect(existsSync(path.join(dir, "old"))).toBe(false);
  expect(existsSync(path.join(dir, "recent", "turn", "0.bin"))).toBe(true);
  await cleanCheckpoints(path.join(dir, "none"), new Date());
});
