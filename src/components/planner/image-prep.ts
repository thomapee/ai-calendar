const ALLOWED = ["image/png", "image/jpeg", "image/webp"] as const;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SIDE = 4096;
const MAX_ASPECT = 3;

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
  toPng: (
    bitmap: Bitmap,
    width: number,
    height: number,
  ) => Promise<Blob | null>;
};

const browserDeps: ImageDeps = {
  decode: (file) => createImageBitmap(file),
  toPng: (bitmap, width, height) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return Promise.resolve(null);
    ctx.drawImage(bitmap as ImageBitmap, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  },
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
 * 4096 px is re-encoded as PNG, scaled to fit 4096.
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
      const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
      const png = await deps.toPng(
        bitmap,
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale)),
      );
      if (!png) return { ok: false, error: UNREADABLE };
      blob = png;
      outType = "image/png";
    }
    if (blob.size > MAX_BYTES) return { ok: false, error: TOO_BIG };
    return { ok: true, mediaType: outType, base64: await toBase64(blob) };
  } catch {
    return { ok: false, error: UNREADABLE };
  } finally {
    bitmap.close?.();
  }
}
