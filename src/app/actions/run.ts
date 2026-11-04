import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { SAVE_FAILED } from "@/lib/messages";
import type { ActionResult } from "@/server/planner/validation";

/**
 * Parses `raw`, runs `write` and revalidates `paths` on success. Never throws:
 * invalid input and unexpected errors come back as `{ ok: false }`.
 * `write` may itself return `{ ok: false }` (e.g. a refused block); only a
 * result with `ok: true` revalidates.
 */
export function runAction<S extends z.ZodType, R extends { ok: boolean }>(
  schema: S,
  raw: unknown,
  write: (input: z.infer<S>) => R,
  paths: string[] = ["/"],
): R | { ok: false; error: string } {
  let result: R;
  try {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "輸入無效",
      };
    }
    result = write(parsed.data);
  } catch (error) {
    console.error(error);
    return { ok: false, error: SAVE_FAILED };
  }
  if (result.ok) for (const p of paths) revalidatePath(p);
  return result;
}

/** Like `runAction` for writes that return a plain value. */
export function run<S extends z.ZodType, T>(
  schema: S,
  raw: unknown,
  write: (input: z.infer<S>) => T,
  paths?: string[],
): ActionResult<T> {
  return runAction(
    schema,
    raw,
    (input) => ({ ok: true as const, data: write(input) }),
    paths,
  );
}
