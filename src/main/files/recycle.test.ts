import { NO_RECYCLE_BIN, recycleOnly, windowsDriveType } from "./recycle";

test("only a fixed drive's files go to the Recycle Bin; its type is asked once per drive", async () => {
  const trashed: string[] = [];
  const asked: string[] = [];
  const trash = recycleOnly(
    (p) => Promise.resolve(void trashed.push(p)),
    (root) => {
      asked.push(root);
      return Promise.resolve(root === "C:\\" ? "Fixed" : "Removable");
    },
  );
  await trash("C:\\work\\a.txt");
  await trash("c:\\work\\b.txt");
  await expect(trash("E:\\隨身碟\\c.txt")).rejects.toThrow(NO_RECYCLE_BIN);
  expect(trashed).toEqual(["C:\\work\\a.txt", "c:\\work\\b.txt"]);
  expect(asked).toEqual(["C:\\", "E:\\"]);
});

test("Windows says the system drive is fixed", async () => {
  expect(await windowsDriveType(`${process.env.SystemDrive ?? "C:"}\\`)).toBe(
    "Fixed",
  );
});
