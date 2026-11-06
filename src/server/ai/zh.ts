import { Converter } from "opencc-js/cn2t";

// The OpenCC dictionaries are large; keep them out of any client bundle.
if (typeof window !== "undefined") throw new Error("zh.ts is server-only");

const convert = Converter({ from: "cn", to: "twp" });

/** Simplified Chinese to Taiwan usage (characters and phrases). */
export function toTaiwan(s: string): string {
  return convert(s);
}

/** Converts every string value in a parsed JSON structure; other values pass through. */
export function toTaiwanDeep<T>(v: T): T {
  if (typeof v === "string") return toTaiwan(v) as T;
  if (Array.isArray(v))
    return (v as unknown[]).map((x) => toTaiwanDeep(x)) as T;
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, toTaiwanDeep(x)]),
    ) as T;
  }
  return v;
}

/** Comparison key for names: Taiwan usage, NFKC, no whitespace, full-width parentheses folded. */
export function normalizeName(s: string): string {
  return toTaiwan(s)
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/（/g, "(")
    .replace(/）/g, ")");
}
