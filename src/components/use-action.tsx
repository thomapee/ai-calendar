"use client";

import { useState, useTransition, type FormEvent } from "react";
import { SAVE_FAILED } from "@/lib/messages";
import type { ActionResult } from "@/server/planner/validation";

/**
 * Runs server actions inside a transition and keeps the last error text.
 * `submit` handles a form: it passes the form data to `call`, clears the form
 * on success (unless `reset` is false) and keeps the input on failure.
 */
export function useAction() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(call: () => Promise<ActionResult<unknown>>, onOk?: () => void) {
    startTransition(async () => {
      try {
        const result = await call();
        if (result.ok) {
          setError(null);
          onOk?.();
        } else {
          setError(result.error);
        }
      } catch {
        setError(SAVE_FAILED);
      }
    });
  }

  function submit(
    event: FormEvent<HTMLFormElement>,
    call: (data: FormData) => Promise<ActionResult<unknown>>,
    reset = true,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    run(
      () => call(new FormData(form)),
      () => {
        if (reset) form.reset();
      },
    );
  }

  return { error, pending, run, submit };
}

export function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {error}
    </p>
  ) : null;
}

export function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/** Empty text becomes undefined so optional schema fields stay absent. */
export function optionalText(data: FormData, name: string) {
  return field(data, name) || undefined;
}

export const inputClass =
  "rounded border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900";
export const buttonClass =
  "rounded border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";
