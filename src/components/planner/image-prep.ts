const ALLOWED = ["image/png", "image/jpeg", "image/webp"] as const;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SIDE = 4096;
const MAX_ASPECT = 3;
const JPEG_QUALITY = 0.9;
const STEP_SCALE = 0.8;
const MAX_STEPS = 4;

export const WRONG_TYPE = "只支援 PNG、JPEG、WebP 圖片";
export const TOO_BIG = "圖片太大（上限 4 MB）";
export const TOO_TALL = "圖片太長，請分段截圖";
export const UNREADABLE = "圖片無法讀取，請換一張截圖";

type MediaType = (typeof ALLOWED)[number];
export type PreparedImage =
  | { ok: true; mediaType: MediaType; base64: string }
  | { ok: false; error: string };

export type Bitmap = { width: number; height: number; close?: () => void };

/** Browser services, injectable so tests need no canvas. */
export type ImageDeps = {
  decode: (file: Blob) => Promise<Bitmap>;
  toJpeg: (
    bitmap: Bitmap,
    width: number,
    height: number,
  ) => Promise<Blob | null>;
};

/** JPEG encoder over a canvas, white-filled first because JPEG has no alpha (transparent PNGs would turn black). */
export function canvasToJpeg(
  createCanvas: () => HTMLCanvasElement,
): ImageDeps["toJpeg"] {
  return (bitmap, width, height) => {
    const canvas = createCanvas();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return Promise.resolve(null);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap as ImageBitmap, 0, 0, width, height);
    return new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
    );
  };
}

const browserDeps: ImageDeps = {
  decode: (file) => createImageBitmap(file),
  toJpeg: canvasToJpeg(() => document.createElement("canvas")),
};

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Checks a picked, pasted or dropped file and returns it ready to send. Normal
 * screenshots pass through byte-identical; a file over 4 MB or with a side over
 * 4096 px is re-encoded as JPEG (quality 0.9) scaled to fit 4096, then scaled
 * down by 0.8 up to 4 more times while it is still over 4 MB.
 */
export async function prepareImage(
  file: File,
  deps: ImageDeps = browserDeps,
): Promise<PreparedImage> {
  const mediaType = ALLOWED.find((t) => t === file.type);
  if (!mediaType) return { ok: false, error: WRONG_TYPE };
  let bitmap: Bitmap;
  try {
    bitmap = await deps.decode(file);
  } catch {
    return { ok: false, error: UNREADABLE };
  }
  try {
    const { width, height } = bitmap;
    if (width <= 0 || height <= 0) return { ok: false, error: UNREADABLE };
    if (Math.max(width, height) / Math.min(width, height) > MAX_ASPECT) {
      return { ok: false, error: TOO_TALL };
    }
    let blob: Blob = file;
    let outType: MediaType = mediaType;
    if (file.size > MAX_BYTES || Math.max(width, height) > MAX_SIDE) {
      let scale = Math.min(1, MAX_SIDE / Math.max(width, height));
      for (let step = 0; ; step++) {
        const jpeg = await deps.toJpeg(
          bitmap,
          Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale)),
        );
        if (!jpeg) return { ok: false, error: UNREADABLE };
        blob = jpeg;
        if (blob.size <= MAX_BYTES || step === MAX_STEPS) break;
        scale *= STEP_SCALE;
      }
      outType = "image/jpeg";
    }
    if (blob.size > MAX_BYTES) return { ok: false, error: TOO_BIG };
    return { ok: true, mediaType: outType, base64: await toBase64(blob) };
  } catch {
    return { ok: false, error: UNREADABLE };
  } finally {
    bitmap.close?.();
  }
}
