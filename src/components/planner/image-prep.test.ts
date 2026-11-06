import { canvasToJpeg, prepareImage, type ImageDeps } from "./image-prep";

const MB = 1024 * 1024;

function file(size: number, type: string) {
  return new File([new Uint8Array(size)], "shot", { type });
}

/** A fake JPEG encoder whose output size follows the pixel count. */
function deps(width: number, height: number, bytesPerPixel = 0.1) {
  const toJpeg = vi.fn<ImageDeps["toJpeg"]>((_b, w, h) =>
    Promise.resolve(
      new Blob([new Uint8Array(Math.round(w * h * bytesPerPixel))]),
    ),
  );
  const d: ImageDeps = {
    decode: vi.fn().mockResolvedValue({ width, height }),
    toJpeg,
  };
  return { d, toJpeg };
}

const sizes = (m: ReturnType<typeof deps>["toJpeg"]) =>
  m.mock.calls.map(([, w, h]) => [w, h]);

describe("prepareImage", () => {
  it("sends a normal screenshot byte-identical", async () => {
    const { d, toJpeg } = deps(1920, 1080);
    const r = await prepareImage(file(3, "image/jpeg"), d);
    expect(r).toEqual({
      ok: true,
      mediaType: "image/jpeg",
      base64: "AAAA", // three zero bytes
    });
    expect(toJpeg).not.toHaveBeenCalled();
  });

  it("refuses a GIF without decoding", async () => {
    const { d } = deps(10, 10);
    const r = await prepareImage(file(3, "image/gif"), d);
    expect(r).toEqual({ ok: false, error: "只支援 PNG、JPEG、WebP 圖片" });
    expect(d.decode).not.toHaveBeenCalled();
  });

  it("refuses an aspect ratio above 3:1", async () => {
    const { d } = deps(5000, 1000);
    const r = await prepareImage(file(3, "image/png"), d);
    expect(r).toEqual({ ok: false, error: "圖片太長，請分段截圖" });
  });

  it("accepts exactly 3:1", async () => {
    const { d } = deps(3000, 1000);
    expect((await prepareImage(file(3, "image/png"), d)).ok).toBe(true);
  });

  it("re-encodes a file over 4 MB as JPEG", async () => {
    const { d, toJpeg } = deps(3000, 2000);
    const r = await prepareImage(file(5 * MB, "image/png"), d);
    expect(sizes(toJpeg)).toEqual([[3000, 2000]]);
    expect(toJpeg.mock.calls[0]![0]).toEqual({ width: 3000, height: 2000 });
    expect(r.ok && r.mediaType).toBe("image/jpeg");
    expect(r.ok && atob(r.base64).length).toBe(600_000);
  });

  it("scales a side over 4096 to fit", async () => {
    const { d, toJpeg } = deps(8192, 4096);
    const r = await prepareImage(file(3, "image/webp"), d);
    expect(sizes(toJpeg)).toEqual([[4096, 2048]]);
    expect(r.ok && r.mediaType).toBe("image/jpeg");
  });

  it("steps down by 0.8 until the JPEG fits under 4 MB", async () => {
    const { d, toJpeg } = deps(4000, 3000, 0.5);
    const r = await prepareImage(file(6 * MB, "image/png"), d);
    // 6,000,000 bytes at full size, then 3,840,000 at 0.8.
    expect(sizes(toJpeg)).toEqual([
      [4000, 3000],
      [3200, 2400],
    ]);
    expect(r.ok && r.mediaType).toBe("image/jpeg");
    expect(r.ok && atob(r.base64).length).toBe(3_840_000);
  });

  it("refuses when the JPEG is still over 4 MB after 4 steps", async () => {
    const { d, toJpeg } = deps(3000, 2000, 10);
    const r = await prepareImage(file(6 * MB, "image/png"), d);
    expect(sizes(toJpeg)).toEqual([
      [3000, 2000],
      [2400, 1600],
      [1920, 1280],
      [1536, 1024],
      [1229, 819],
    ]);
    expect(r).toEqual({ ok: false, error: "圖片太大（上限 4 MB）" });
  });

  it("reports an encoder that gives nothing back", async () => {
    const d: ImageDeps = {
      decode: vi.fn().mockResolvedValue({ width: 3000, height: 2000 }),
      toJpeg: vi.fn().mockResolvedValue(null),
    };
    const r = await prepareImage(file(5 * MB, "image/png"), d);
    expect(r).toEqual({ ok: false, error: "圖片無法讀取，請換一張截圖" });
  });

  it("reports an undecodable image", async () => {
    const d: ImageDeps = {
      decode: vi.fn().mockRejectedValue(new Error("bad")),
      toJpeg: vi.fn(),
    };
    const r = await prepareImage(file(3, "image/png"), d);
    expect(r).toEqual({ ok: false, error: "圖片無法讀取，請換一張截圖" });
  });
});

describe("canvasToJpeg", () => {
  it("fills the canvas white before drawing so transparency is not black", async () => {
    const calls: string[] = [];
    const ctx = {
      set fillStyle(v: string) {
        calls.push(`fillStyle=${v}`);
      },
      fillRect: (...a: number[]) => calls.push(`fillRect(${a.join(",")})`),
      drawImage: () => calls.push("drawImage"),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (cb: BlobCallback) => cb(new Blob(["x"])),
    } as unknown as HTMLCanvasElement;
    const blob = await canvasToJpeg(() => canvas)(
      { width: 9, height: 9 },
      30,
      20,
    );
    expect(blob?.size).toBe(1);
    expect(calls).toEqual([
      "fillStyle=#fff",
      "fillRect(0,0,30,20)",
      "drawImage",
    ]);
  });
});
