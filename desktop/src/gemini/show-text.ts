/** Longest command or path block a student is shown; anything longer is refused, not cut. */
export const BLOCK_CAP = 2000;

/** Characters that hide or reorder text: bidi, zero-width, line separators, controls. */
export const INVISIBLE =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\u{E0000}-\u{E007F}]/u;

function escape(ch: string): string {
  const hex = (ch.codePointAt(0) ?? 0).toString(16).toUpperCase();
  return `‹U+${hex.padStart(4, "0")}›`;
}

/**
 * Makes text safe to show: invisible and control characters become `‹U+XXXX›`, leading and
 * trailing whitespace is shown, and the result is cut at `cap` display characters.
 * `\n` and `\t` inside the text survive only when `multiline` is set.
 */
export function showText(
  value: string,
  cap: number,
  multiline: boolean,
): { text: string; cut: boolean } {
  const chars = Array.from(value);
  let lead = 0;
  while (lead < chars.length && /\s/u.test(chars[lead]!)) lead += 1;
  let trail = chars.length;
  while (trail > lead && /\s/u.test(chars[trail - 1]!)) trail -= 1;
  let out = "";
  for (const [i, ch] of chars.entries()) {
    const keep = multiline && (ch === "\n" || ch === "\t");
    const edge = i < lead || i >= trail;
    const piece =
      (edge && /\s/u.test(ch)) ||
      (!keep && INVISIBLE.test(ch)) ||
      (!multiline && (ch === "\n" || ch === "\t"))
        ? escape(ch)
        : ch;
    if (out.length + piece.length > cap) return { text: out, cut: true };
    out += piece;
  }
  return { text: out, cut: false };
}
