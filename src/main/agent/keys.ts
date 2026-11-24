import { readFile } from "node:fs/promises";
import { ActionError } from "../actions";
import { writeAtomic } from "../store";

/** Electron `safeStorage` in the app; a reversible fake in tests. */
export type Cipher = {
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<string>;
};

export type Keys = {
  get(provider: string): Promise<string | null>;
  set(provider: string, key: string): Promise<void>;
  remove(provider: string): Promise<void>;
  /** Which providers have a key; never the keys themselves. Worked out once, until a key changes. */
  status(): Promise<Record<string, boolean>>;
};

/** The providers a student can add a key for, in the order 設定 lists them. */
export const KEY_PROVIDERS = [
  { id: "google", name: "Google Gemini" },
  { id: "openai", name: "OpenAI" },
  { id: "anthropic", name: "Anthropic" },
  { id: "openrouter", name: "OpenRouter" },
] as const;

export const providerName = (id: string): string =>
  KEY_PROVIDERS.find((p) => p.id === id)?.name ?? id;

type Stored = Record<string, string>;

/** API keys, each encrypted with `cipher`, in one JSON file of base64 strings. */
export function createKeys(file: string, cipher: Cipher): Keys {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  async function load(): Promise<Stored> {
    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return {};
      return Object.fromEntries(
        Object.entries(parsed).filter(
          (e): e is [string, string] => typeof e[1] === "string",
        ),
      );
    } catch {
      return {};
    }
  }

  /** `status`, kept: every view the chat gets asks for it, and each answer decrypts every key. */
  let status: Promise<Record<string, boolean>> | null = null;

  async function save(stored: Stored): Promise<void> {
    await writeAtomic(file, JSON.stringify(stored));
    status = null;
  }

  const keys: Keys = {
    get: async (provider) => {
      const value = (await load())[provider];
      if (!value || !(await cipher.available())) return null;
      try {
        return await cipher.decrypt(Buffer.from(value, "base64"));
      } catch {
        return null;
      }
    },
    set: (provider, key) =>
      serial(async () => {
        const trimmed = key.trim();
        if (!trimmed) throw new ActionError("請貼上 API 金鑰");
        if (!(await cipher.available()))
          throw new ActionError("這台電腦無法安全保存金鑰");
        const stored = await load();
        stored[provider] = (await cipher.encrypt(trimmed)).toString("base64");
        await save(stored);
      }),
    remove: (provider) =>
      serial(async () => {
        const stored = await load();
        if (!(provider in stored)) return;
        delete stored[provider];
        await save(stored);
      }),
    status: () =>
      (status ??= (async () => {
        const result: Record<string, boolean> = {};
        for (const provider of Object.keys(await load()))
          if (await keys.get(provider)) result[provider] = true;
        return result;
      })()),
  };
  return keys;
}
