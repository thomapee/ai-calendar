import type { z } from "zod";

/** A refusal the student can act on; the message is shown as is. */
export class ActionError extends Error {
  override name = "ActionError";
}

export const BAD_INPUT = "輸入有誤";

/**
 * Parses action input, turning a schema failure into 輸入有誤. A key sent as undefined is left
 * out, as if not sent: spread over the data, it would erase that field.
 */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ActionError(BAD_INPUT);
  const data: unknown = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data))
    return result.data;
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== undefined),
  ) as T;
}
