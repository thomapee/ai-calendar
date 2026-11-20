// Simplified-only guard for AI 代理 replies (ported from the old agent's reply filter). s2twp is not
// idempotent on Traditional text (台灣→臺灣, 服務對象→服務物件, 文件→檔案), so a clause is
// converted only when a character-level cn→tw conversion would change it, and backtick spans
// are never touched. The converters are injected: OpenCC's tables stay out of this module.
import type * as OpenCC from "opencc-js/cn2t";

export type ZhConverters = {
  /** OpenCC cn → twp (characters and phrases). */
  s2twp(s: string): string;
  /** OpenCC's STCharacters then TWVariants only, without the phrase tables. */
  chars(s: string): string;
};

/** The two converters from a loaded `opencc-js/cn2t` module. */
export function zhConverters(m: typeof OpenCC): ZhConverters {
  const stCharacters = m.Locale.from.cn?.[0]?.[1];
  const twVariants = m.Locale.to.tw?.[0]?.[1];
  if (!stCharacters || !twVariants) throw new Error("OpenCC tables missing");
  return {
    s2twp: m.Converter({ from: "cn", to: "twp" }),
    chars: m.ConverterFactory([stCharacters], [twVariants]),
  };
}

/** Clause boundaries: whitespace and CJK or ASCII punctuation. */
const CLAUSES = /([\s，。！？；：、,.!?;:）)」』】]+)/;

function guardProse(text: string, conv: ZhConverters): string {
  // 台→臺 alone is not Simplified: both are Taiwan usage.
  const same = (s: string) => s.replaceAll("臺", "台");
  return text
    .split(CLAUSES)
    .map((part) =>
      same(conv.chars(part)) !== same(part) ? conv.s2twp(part) : part,
    )
    .join("");
}

/**
 * Converts Simplified clauses of a reply to Taiwan usage; Traditional text and backtick spans
 * come back unchanged. A run of three or more backticks opens or closes a fence; inside a
 * fence shorter runs (PowerShell's line continuation) change nothing. Outside a fence, a run
 * of one or two opens or closes an inline span, which also ends at a line break.
 */
export function guardReply(text: string, conv: ZhConverters): string {
  let fence = false;
  let inline = false;
  let out = "";
  for (const token of text.split(/(`+|\n)/)) {
    if (token === "\n") {
      inline = false;
      out += token;
    } else if (token.startsWith("`")) {
      if (token.length >= 3 && !inline) fence = !fence;
      else if (token.length < 3 && !fence) inline = !inline;
      out += token;
    } else out += fence || inline ? token : guardProse(token, conv);
  }
  return out;
}
