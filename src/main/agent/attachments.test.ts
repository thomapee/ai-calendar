import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { attachedImages, readableAttachment } from "./attachments";

/** An RGB PNG of random noise: it does not compress, so it is as heavy as an image gets. */
function noisePng(side: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.concat(
    Array.from({ length: side }, () =>
      Buffer.concat([Buffer.alloc(1), randomBytes(side * 3)]),
    ),
  );
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function noisyFiles(count: number, side: number) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "images-"));
  const files: string[] = [];
  for (let i = 0; i < count; i++) {
    const file = path.join(dir, `${i}.png`);
    await writeFile(file, noisePng(side));
    files.push(file);
  }
  return files;
}

describe("attachedImages", () => {
  it("keeps each inline image under 1 MB of base64", async () => {
    const files = await noisyFiles(1, 1500);
    const [image] = await attachedImages(files);
    expect(image!.data.length).toBeLessThanOrEqual(1024 * 1024);
  }, 30000);

  it("sends the images that no longer fit under the total by path only", async () => {
    const files = await noisyFiles(3, 1200);
    const all = await attachedImages(files);
    expect(all).toHaveLength(3);
    const [a, b] = all.map((i) => i.data.length) as [number, number];
    const capped = await attachedImages(files, { totalBytes: a + b - 1 });
    expect(capped).toHaveLength(1);
    expect(capped[0]).toEqual(all[0]);
  }, 60000);
});

describe("readableAttachment", () => {
  it("leaves a file the AI can read where it is, and copies any other in under its own name", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "attach-"));
    const work = path.join(base, "work");
    const dir = path.join(base, "attachments");
    await mkdir(work);
    const inside = path.join(work, "a.txt");
    const outside = path.join(base, "作業題目.pdf");
    await writeFile(inside, "a");
    await writeFile(outside, "pdf");
    expect(await readableAttachment(inside, [work, dir], dir)).toBe(inside);
    const copy = await readableAttachment(outside, [work, dir], dir);
    expect(path.dirname(path.dirname(copy))).toBe(dir);
    expect(path.basename(copy)).toBe("作業題目.pdf");
    expect(await readFile(copy, "utf8")).toBe("pdf");
  });

  it("refuses a file that is not there", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "attach-"));
    await expect(
      readableAttachment(path.join(base, "gone.pdf"), [], base),
    ).rejects.toThrow("找不到檔案：gone.pdf");
  });
});
