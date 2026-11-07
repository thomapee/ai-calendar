export const BAD_KEY_FORMAT = "金鑰格式不正確";

/** Trims `raw` and requires 20-200 printable ASCII characters with no spaces. */
export function checkKeyFormat(
  raw: string,
): { ok: true; key: string } | { ok: false; error: string } {
  const key = raw.trim();
  if (!/^[\x21-\x7e]{20,200}$/.test(key)) {
    return { ok: false, error: BAD_KEY_FORMAT };
  }
  return { ok: true, key };
}
