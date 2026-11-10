import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { BAD_INPUT, SAVE_FAILED } from "@/lib/messages";
import type { ActionResult } from "@/server/planner/validation";

type Failure = { ok: false; error: string };

function parseInput<S extends z.ZodType>(
  schema: S,
  raw: unknown,
): { ok: true; data: z.infer<S> } | Failure {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, error: parsed.error.issues[0]?.message ?? BAD_INPUT };
}

function unexpected(error: unknown): Failure {
  console.error(error);
  return { ok: false, error: SAVE_FAILED };
}

function revalidateOnSuccess<R extends { ok: boolean }>(
  result: R,
  paths: string[],
): R {
  if (result.ok) for (const p of paths) revalidatePath(p);
  return result;
}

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
): R | Failure {
  try {
    const parsed = parseInput(schema, raw);
    if (!parsed.ok) return parsed;
    return revalidateOnSuccess(write(parsed.data), paths);
  } catch (error) {
    return unexpected(error);
  }
}

/** `runAction` for writes that are async (e.g. fetch a calendar, then write). */
export async function runActionAsync<
  S extends z.ZodType,
  R extends { ok: boolean },
>(
  schema: S,
  raw: unknown,
  write: (input: z.infer<S>) => Promise<R>,
  paths: string[] = ["/"],
): Promise<R | Failure> {
  try {
    const parsed = parseInput(schema, raw);
    if (!parsed.ok) return parsed;
    return revalidateOnSuccess(await write(parsed.data), paths);
  } catch (error) {
    return unexpected(error);
  }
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
