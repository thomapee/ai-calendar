import { mkdir, mkdtemp, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { secretFile } from "./secret";

const cipher = {
  available: () => Promise.resolve(true),
  encrypt: (t: string) => Promise.resolve(Buffer.from(t)),
  decrypt: (b: Buffer) => Promise.resolve(b.toString()),
};

test("a read error other than a missing file stops the write instead of emptying the file", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "secret-"));
  // A folder where the file should be: reading it fails with EISDIR, as a lock would.
  const file = path.join(dir, "tronclass.json");
  await mkdir(file);
  const secrets = secretFile(file, cipher);
  await expect(secrets.read()).rejects.toThrow();
  await expect(
    secrets.write(async () => {
      const fields = await secrets.read();
      return Object.keys(fields).length > 0 ? fields : null;
    }),
  ).rejects.toThrow();
  expect((await stat(file)).isDirectory()).toBe(true);
  expect(await secretFile(path.join(dir, "none.json"), cipher).read()).toEqual(
    {},
  );
});
