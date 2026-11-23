import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { ActionError } from "../../actions";
import type { Changes } from "../../store";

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
  /** Returns one line for the model saying what happened. */
  run: (args: z.infer<S>, ctx?: ToolContext) => Promise<string>;
};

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
      let text: string;
      try {
        text = await spec.run(spec.params.parse(params), { signal });
      } catch (err) {
        if (err instanceof ActionError) throw new Error(err.message);
        if (err instanceof z.ZodError) throw new Error("輸入有誤");
        console.error(`Tool ${spec.name} failed:`, err);
        throw new Error(UNEXPECTED);
      }
      return { content: [{ type: "text", text }], details: undefined };
    },
  };
}
