import { readFile } from "node:fs/promises";
import { z } from "zod";
import { writeAtomic } from "../store";
import type { AgySessions, SavedSession } from "./antigravity";

/** Conversations kept; past this the ones longest unused go, and start afresh if opened again. */
const MAX = 500;

const saved = z.record(
  z.string(),
  z.object({
    acpSession: z.string(),
    sent: z.object({ count: z.number(), digest: z.string() }),
  }),
);

/** Which agy session each conversation is in, in a JSON file; without it they start afresh. */
export function agySessions(file: string): AgySessions {
  let loaded: Promise<Map<string, SavedSession>> | null = null;
  const load = () =>
    (loaded ??= readFile(file, "utf8")
      .then((text) => new Map(Object.entries(saved.parse(JSON.parse(text)))))
      .catch(() => new Map<string, SavedSession>()));
  let writing: Promise<unknown> = Promise.resolve();
  return {
    get: async (conversation) => {
      // What was set or forgotten just before counts.
      await writing;
      return (await load()).get(conversation) ?? null;
    },
    set: (conversation, session) => {
      writing = writing
        .then(async () => {
          const all = await load();
          // The newest goes last.
          const had = all.delete(conversation);
          if (session) all.set(conversation, session);
          else if (!had) return;
          for (const key of all.keys()) {
            if (all.size <= MAX) break;
            all.delete(key);
          }
          await writeAtomic(file, JSON.stringify(Object.fromEntries(all)));
        })
        .catch((err: unknown) => console.error("Saving agy sessions:", err));
    },
  };
}
