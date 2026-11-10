// Simplified-only guard for agent replies (plan G5, research §3). s2twp is not idempotent on
// Traditional text (台灣→臺灣, 服務對象→服務物件, 文件→檔案), so a clause is converted only when
// a character-level cn→tw conversion would change it, and backtick spans are never touched.
import { Converter, ConverterFactory, Locale } from "../vendor/cn2t.js";

const s2twp = Converter({ from: "cn", to: "twp" });
// Characters only: OpenCC's STCharacters then TWVariants, without the phrase tables (which
// rewrite Traditional words such as 了解→瞭解).
const [[, stCharacters]] = Locale.from.cn;
const [[, twVariants]] = Locale.to.tw;
const charsToTw = ConverterFactory([stCharacters], [twVariants]);

/** Clause boundaries: whitespace and CJK or ASCII punctuation. */
const BOUNDARY = /[\s，。！？；：、,.!?;:）)」』】]/;
const CLAUSES = new RegExp(`(${BOUNDARY.source}+)`);
/** Longest text held back while waiting for a boundary. */
const MAX_PENDING = 48;

/** Whether character-level cn→tw changes a clause, ignoring 台→臺 (both are Taiwan usage). */
function looksSimplified(clause) {
  const same = (s) => s.replaceAll("臺", "台");
  return same(charsToTw(clause)) !== same(clause);
}

function guardProse(text) {
  return text
    .split(CLAUSES)
    .map((part) => (looksSimplified(part) ? s2twp(part) : part))
    .join("");
}

/** Where a piece starts: inside a ``` fence, inside an inline backtick span. */
const START = Object.freeze({ fence: false, inline: false });

/**
 * Converts one piece of a reply, given the code state it starts in. A run of three or more
 * backticks opens or closes a fence; inside a fence shorter runs (such as PowerShell's line
 * continuation) change nothing. Outside a fence, a run of one or two opens or closes an inline
 * span, which also ends at a line break.
 * @param {string} text
 * @param {{ fence: boolean, inline: boolean }} state
 * @returns {{ text: string, state: { fence: boolean, inline: boolean } }}
 */
function guardPiece(text, state) {
  let { fence, inline } = state;
  let out = "";
  for (const token of text.split(/(`+|\n)/)) {
    if (token === "\n") {
      inline = false;
      out += token;
    } else if (token.startsWith("`")) {
      if (token.length >= 3 && !inline) fence = !fence;
      else if (token.length < 3 && !fence) inline = !inline;
      out += token;
    } else out += fence || inline ? token : guardProse(token);
  }
  return { text: out, state: { fence, inline } };
}

/**
 * Converts Simplified clauses of a reply to Taiwan usage; Traditional text and backtick spans
 * come back unchanged.
 * @param {string} text
 * @returns {string}
 */
export function zhGuard(text) {
  return guardPiece(text, START).text;
}

/**
 * The `llm/stream` transform: buffers each text block's deltas up to a boundary and converts
 * them with {@link zhGuard}; the block-end text is the concatenation of what was streamed, so
 * the stored reply matches what the student saw. Tool-call and reasoning chunks pass through
 * untouched.
 * @param {AsyncIterable<any>} source
 */
export async function* toTraditional(source) {
  /** @type {Map<number, { pending: string, state: typeof START, raw: string, out: string }>} */
  const blocks = new Map();
  const stateOf = (index) => {
    let s = blocks.get(index);
    if (!s)
      blocks.set(index, (s = { pending: "", state: START, raw: "", out: "" }));
    return s;
  };
  const take = (s, cut) => {
    const piece = guardPiece(s.pending.slice(0, cut), s.state);
    s.pending = s.pending.slice(cut);
    s.state = piece.state;
    s.out += piece.text;
    return piece.text;
  };
  function* flushAll() {
    for (const [index, s] of blocks)
      if (s.pending)
        yield { type: "text-delta", index, text: take(s, s.pending.length) };
  }

  for await (const ch of source) {
    if (ch.type === "text-delta") {
      const s = stateOf(ch.index);
      s.raw += ch.text;
      s.pending += ch.text;
      let cut = 0;
      for (let i = s.pending.length - 1; i >= 0; i--)
        if (BOUNDARY.test(s.pending[i])) {
          cut = i + 1;
          break;
        }
      if (cut === 0 && s.pending.length > MAX_PENDING)
        cut = s.pending.length - 4;
      while (cut > 0 && s.pending[cut - 1] === "`") cut--; // keep a backtick run whole
      if (cut > 0) yield { ...ch, text: take(s, cut) };
      continue;
    }
    if (ch.type === "block-end" && ch.block?.type === "text") {
      const s = stateOf(ch.index);
      if (s.pending)
        yield {
          type: "text-delta",
          index: ch.index,
          text: take(s, s.pending.length),
        };
      const text = s.raw === ch.block.text ? s.out : zhGuard(ch.block.text);
      blocks.delete(ch.index);
      yield { ...ch, block: { ...ch.block, text } };
      continue;
    }
    if (ch.type === "finish") yield* flushAll();
    yield ch;
  }
  yield* flushAll();
}
