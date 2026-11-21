import type { z } from "zod";

/** A refusal the student can act on; the message is shown as is. */
export class ActionError extends Error {
  override name = "ActionError";
}

export const BAD_INPUT = "輸入有誤";

/** Parses action input, turning a schema failure into 輸入有誤. */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ActionError(BAD_INPUT);
  return result.data;
}
