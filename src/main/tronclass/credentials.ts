import { readFile, rm } from "node:fs/promises";
import { ActionError } from "../actions";
import { writeAtomic } from "../store";

/** Electron `safeStorage` in the app; a reversible fake in tests. */
export type Cipher = {
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<string>;
};

export type TronClassCredentials = {
  baseUrl: string;
  username: string;
  password: string;
};

export type TronClassMeta = {
  baseUrl: string;
  username: string;
};

export type CredentialStore = {
  get(): Promise<TronClassCredentials | null>;
  meta(): Promise<TronClassMeta | null>;
  set(input: TronClassCredentials): Promise<void>;
  clear(): Promise<void>;
  canStore(): Promise<boolean>;
  /** False after the saved password was auto-submitted and did not sign in. */
  autoLoginAllowed(): Promise<boolean>;
  /** Cleared only by `set`: signing in by hand says nothing about the saved password. */
  markAutoLoginFailed(): Promise<void>;
};

type StoredFile = {
  baseUrl: string;
  username: string;
  password: string;
  /** Kept until the account is saved again, so a school SSO is not locked by retries. */
  autoLoginFailed?: boolean;
};

/**
 * Normalizes a school TronClass URL to its `https://host[:port]` origin.
 * Refuses non-HTTPS schemes so credentials never travel in plain text.
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new ActionError("請輸入學校 TronClass 網址");
  if (/^(javascript|data|file|vbscript):/i.test(trimmed))
    throw new ActionError("TronClass 網址必須使用 https://");
  let url: URL;
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    throw new ActionError("TronClass 網址格式不正確");
  }
  if (url.protocol !== "https:" || !url.hostname || !url.hostname.includes("."))
    throw new ActionError("TronClass 網址必須使用 https://");
  return url.origin;
}

/**
 * Stores TronClass credentials in one JSON file with the password encrypted via `cipher`
 * (Electron `safeStorage`). Refuses to save when encryption is unavailable.
 */
export function createCredentialStore(
  file: string,
  cipher: Cipher,
): CredentialStore {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  async function load(): Promise<StoredFile | null> {
    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return null;
      const obj = parsed as Record<string, unknown>;
      if (
        typeof obj.baseUrl !== "string" ||
        typeof obj.username !== "string" ||
        typeof obj.password !== "string"
      )
        return null;
      return {
        baseUrl: obj.baseUrl,
        username: obj.username,
        password: obj.password,
        ...(obj.autoLoginFailed === true ? { autoLoginFailed: true } : {}),
      };
    } catch {
      return null;
    }
  }

  return {
    canStore: () => cipher.available(),

    autoLoginAllowed: async () => !(await load())?.autoLoginFailed,
    markAutoLoginFailed: () =>
      serial(async () => {
        const stored = await load();
        if (!stored || stored.autoLoginFailed) return;
        await writeAtomic(
          file,
          JSON.stringify({ ...stored, autoLoginFailed: true }),
        );
      }),

    meta: async () => {
      const stored = await load();
      if (!stored) return null;
      return { baseUrl: stored.baseUrl, username: stored.username };
    },

    get: async () => {
      const stored = await load();
      if (!stored || !(await cipher.available())) return null;
      try {
        const password = await cipher.decrypt(
          Buffer.from(stored.password, "base64"),
        );
        if (!password) return null;
        return {
          baseUrl: stored.baseUrl,
          username: stored.username,
          password,
        };
      } catch {
        return null;
      }
    },

    set: (input) =>
      serial(async () => {
        const baseUrl = normalizeBaseUrl(input.baseUrl);
        const username = input.username.trim();
        if (!username) throw new ActionError("請輸入 TronClass 帳號");
        if (!input.password) throw new ActionError("請輸入 TronClass 密碼");
        if (!(await cipher.available()))
          throw new ActionError("這台電腦無法安全保存帳號密碼");
        const encrypted = (await cipher.encrypt(input.password)).toString(
          "base64",
        );
        const payload: StoredFile = {
          baseUrl,
          username,
          password: encrypted,
        };
        await writeAtomic(file, JSON.stringify(payload));
      }),

    clear: () =>
      serial(async () => {
        await rm(file, { force: true });
      }),
  };
}
