import type { z } from "zod";
import { idSchema } from "../../shared/schema";

/** A refusal the student can act on; the message is shown as is. */
export class ActionError extends Error {
  override name = "ActionError";
}

export const BAD_INPUT = "輸入有誤";

/** What a run the student stopped rejects with. */
export const STOPPED = "已停止";

/** The most items one batch action takes. */
export const MAX_BATCH = 100;

/** Parses a batch's ids, refusing an empty or too long list. */
export function parseIds(ids: readonly string[]): string[] {
  if (ids.length === 0 || ids.length > MAX_BATCH)
    throw new ActionError(`一次要處理 1 到 ${MAX_BATCH} 項`);
  return ids.map((id) => parse(idSchema, id));
}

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
