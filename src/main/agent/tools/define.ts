import type { ImageContent } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { ActionError } from "../../actions";
import type { Changes } from "../../store";
import { loadPi } from "../pi";

const UNEXPECTED = "發生錯誤，請再試一次";

/** The store as the AI's tools see it: every undo entry is labelled 「AI …」. */
export function aiChanges(store: Changes): Changes {
  return {
    get data() {
      return store.data;
    },
    change: (label, fn) =>
      store.change(
        typeof label === "function"
          ? (result) => `AI ${label(result)}`
          : `AI ${label}`,
        fn,
      ),
  };
}

/**
 * The most UTF-8 bytes an app tool gives the model in one result: Pi's `DEFAULT_MAX_BYTES`, the
 * limit of its own read and PowerShell tools (kept here because Pi loads only asynchronously).
 */
export const MAX_OUTPUT_BYTES = 50 * 1024;
const TRIMMED =
  "\n…（內容太長，後面已省略。請縮小範圍再查，例如較短的日期、單一課程或較少頁數）";

/** `text` cut with Pi's `truncateHead` (whole lines only) and a note on how to ask for less. */
async function capOutput(text: string): Promise<string> {
  const { truncateHead } = await loadPi();
  const cut = truncateHead(text, {
    maxBytes: MAX_OUTPUT_BYTES,
    maxLines: Number.POSITIVE_INFINITY,
  });
  if (!cut.truncated) return text;
  // A first line over the cap: Pi keeps nothing of it, so keep its start.
  const head = cut.firstLineExceedsLimit
    ? text.slice(0, MAX_OUTPUT_BYTES / 4)
    : cut.content;
  return head + TRIMMED;
}

/** What a tool says: text, with page images when it has any. */
export type ToolOutput = string | { text: string; images: ImageContent[] };

/** What Pi gives a running tool besides its arguments. */
export type ToolContext = {
  /** Aborts when the student presses 停止. */
  signal?: AbortSignal;
};

export type AppToolSpec<S extends z.ZodType> = {
  name: string;
  /** What the chat shows for a call, in Traditional Chinese. */
  label: string;
  /** For the model. */
  description: string;
  params: S;
  /** Returns the text for the model: one line for a change, the data for a lookup. */
  run: (args: z.infer<S>, ctx?: ToolContext) => Promise<ToolOutput>;
  /**
   * `params` has `final` (`END`): a call that sets it and succeeds ends the run, with no reply after
   * it, when every other call of the same step does too.
   */
  ends?: boolean;
};

/** The parameter of a tool with `ends`. */
export const END = { final: z.boolean().optional() };
/** What the model is told of `final`, once in each such tool's description. */
export const END_NOTE =
  "final: true if this finishes the request (no reply after).";

/**
 * A Pi tool whose parameters are a zod schema, sent to the model as plain JSON Schema (Pi
 * validates arguments with its own JSON Schema compiler). An `ActionError` reaches the model as
 * its message; anything else as a generic error, logged here.
 */
export function appTool<S extends z.ZodType>(
  spec: AppToolSpec<S>,
): ToolDefinition {
  const schema: Record<string, unknown> = z.toJSONSchema(spec.params, {
    io: "input",
  });
  delete schema.$schema;
  return {
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: schema,
    // Sequential keeps the AI's own steps in order (a later step sees what an earlier one did).
    executionMode: "sequential",
    async execute(_id, params, signal) {
      let out: ToolOutput;
      try {
        out = await spec.run(spec.params.parse(params), { signal });
      } catch (err) {
        if (err instanceof ActionError) throw new Error(err.message);
        if (err instanceof z.ZodError) throw new Error("輸入有誤");
        console.error(`Tool ${spec.name} failed:`, err);
        throw new Error(UNEXPECTED);
      }
      const { text, images } =
        typeof out === "string" ? { text: out, images: [] } : out;
      const end =
        spec.ends === true && (params as { final?: unknown }).final === true;
      return {
        content: [{ type: "text", text: await capOutput(text) }, ...images],
        details: undefined,
        ...(end && { terminate: true }),
      };
    },
  };
}

/** A copy of `schema` without the `description` of any property: the tool's own says it all. */
function withoutDescriptions(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutDescriptions);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, v]) => key !== "description" || typeof v !== "string")
      .map(([key, v]) => [key, withoutDescriptions(v)]),
  );
}

/**
 * One of Pi's tools as the model is told of it in `description` alone, its parameters' own
 * descriptions dropped: every request carries them, and Pi's are written for coding at length.
 */
export function brief(
  tool: ToolDefinition,
  description: string,
): ToolDefinition {
  return {
    ...tool,
    description,
    parameters: withoutDescriptions(
      tool.parameters,
    ) as ToolDefinition["parameters"],
  };
}
