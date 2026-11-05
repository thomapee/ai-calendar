import { prepareImage, type ImageDeps } from "./image-prep";

const MB = 1024 * 1024;

function file(size: number, type: string) {
  return new File([new Uint8Array(size)], "shot", { type });
}

function deps(width: number, height: number, png = new Blob(["png"])) {
  const toPng = vi.fn<ImageDeps["toPng"]>().mockResolvedValue(png);
  const d: ImageDeps = {
    decode: vi.fn().mockResolvedValue({ width, height }),
    toPng,
  };
  return { d, toPng };
}

describe("prepareImage", () => {
  it("sends a normal screenshot byte-identical", async () => {
    const { d, toPng } = deps(1920, 1080);
    const r = await prepareImage(file(3, "image/jpeg"), d);
    expect(r).toEqual({
      ok: true,
      mediaType: "image/jpeg",
      base64: "AAAA", // three zero bytes
    });
    expect(toPng).not.toHaveBeenCalled();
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

  it("re-encodes a file over 4 MB as PNG", async () => {
    const { d, toPng } = deps(3000, 2000);
    const r = await prepareImage(file(5 * MB, "image/png"), d);
    expect(toPng).toHaveBeenCalledWith(
      { width: 3000, height: 2000 },
      3000,
      2000,
    );
    expect(r.ok && r.mediaType).toBe("image/png");
    expect(r.ok && atob(r.base64).length).toBeLessThan(4 * MB);
  });

  it("scales a side over 4096 to fit", async () => {
    const { d, toPng } = deps(8192, 4096);
    await prepareImage(file(3, "image/webp"), d);
    expect(toPng).toHaveBeenCalledWith(
      { width: 8192, height: 4096 },
      4096,
      2048,
    );
  });

  it("refuses when the re-encoded PNG is still over 4 MB", async () => {
    const { d } = deps(3000, 2000, new Blob([new Uint8Array(5 * MB)]));
    const r = await prepareImage(file(6 * MB, "image/png"), d);
    expect(r).toEqual({ ok: false, error: "圖片太大（上限 4 MB）" });
  });

  it("reports an undecodable image", async () => {
    const d: ImageDeps = {
      decode: vi.fn().mockRejectedValue(new Error("bad")),
      toPng: vi.fn(),
    };
    const r = await prepareImage(file(3, "image/png"), d);
    expect(r).toEqual({ ok: false, error: "圖片無法讀取，請換一張截圖" });
  });
});
