/** The most page text the AI gets from one read. */
export const MAX_PAGE_CHARS = 40_000;

export const BAD_URL = "網址要以 http:// 或 https:// 開頭";

/** The normalised URL when it is http or https; anything else (file:, data:, …) throws. */
export function checkWebUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(BAD_URL);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error(BAD_URL);
  return url.href;
}

/** `text` cut to `max` characters, with a note at the end when it was cut. */
export function trimText(
  text: string,
  max: number = MAX_PAGE_CHARS,
): { text: string; trimmed: boolean } {
  if (text.length <= max) return { text, trimmed: false };
  return {
    text: `${text.slice(0, max)}\n\n（內容太長，已截斷，只顯示前 ${max} 個字）`,
    trimmed: true,
  };
}

/** `promise`, or a rejection with `message` after `ms`. */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}
