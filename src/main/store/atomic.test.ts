import { mkdtemp, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeAtomic, type AtomicOps } from "./atomic";

const err = (code: string) => Object.assign(new Error(code), { code });

function ops(rename: AtomicOps["rename"]): AtomicOps & { removed: string[] } {
  const removed: string[] = [];
  return {
    writeFile: () => Promise.resolve(),
    rename,
    rm: (f) => {
      removed.push(f);
      return Promise.resolve();
    },
    wait: () => Promise.resolve(),
    removed,
  };
}

test("writes the file through a unique temp name", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "atomic-"));
  const file = path.join(dir, "a.json");
  await Promise.all([writeAtomic(file, "1"), writeAtomic(file, "2")]);
  expect(["1", "2"]).toContain(await readFile(file, "utf8"));
  expect(await readdir(dir)).toEqual(["a.json"]);
});

test("a rename refused with EPERM, EBUSY or EACCES is retried", async () => {
  for (const code of ["EPERM", "EBUSY", "EACCES"]) {
    let calls = 0;
    const o = ops(() =>
      ++calls < 3 ? Promise.reject(err(code)) : Promise.resolve(),
    );
    await writeAtomic("/x/a.json", "t", o);
    expect(calls).toBe(3);
    expect(o.removed).toEqual([]);
  }
});

test("after the last retry the error is thrown and the temp file removed", async () => {
  let calls = 0;
  const o = ops(() => {
    calls++;
    return Promise.reject(err("EPERM"));
  });
  await expect(writeAtomic("/x/a.json", "t", o)).rejects.toThrow("EPERM");
  expect(calls).toBeGreaterThan(1);
  expect(o.removed).toHaveLength(1);
  expect(o.removed[0]).toMatch(/\.tmp$/);
});

test("another error is not retried", async () => {
  let calls = 0;
  const o = ops(() => {
    calls++;
    return Promise.reject(err("ENOSPC"));
  });
  await expect(writeAtomic("/x/a.json", "t", o)).rejects.toThrow("ENOSPC");
  expect(calls).toBe(1);
  expect(o.removed).toHaveLength(1);
});
