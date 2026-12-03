import { ActionError } from "../actions";
import { secretFile, type Cipher } from "../store";

export type Keys = {
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
  remove(): Promise<void>;
  /** Whether a key is saved and readable; worked out once, until the key changes. */
  has(): Promise<boolean>;
};

/** The Gemini API key, encrypted with `cipher`, saved as `google` in a JSON file. */
export function createKeys(file: string, cipher: Cipher): Keys {
  const secrets = secretFile(file, cipher);
  /** `has`, kept: every view the chat gets asks for it, and each answer decrypts the key. */
  let has: Promise<boolean> | null = null;
  const write = async (google: string | null) => {
    await secrets.write(async () => {
      const fields = await secrets.read();
      delete fields.google;
      return google ? { ...fields, google } : fields;
    });
    has = null;
  };

  const keys: Keys = {
    get: async () => secrets.open((await secrets.read()).google),
    set: async (key) => {
      const trimmed = key.trim();
      if (!trimmed) throw new ActionError("請貼上 API 金鑰");
      if (!(await secrets.available()))
        throw new ActionError("這台電腦無法安全保存金鑰");
      await write(await secrets.seal(trimmed));
    },
    remove: () => write(null),
    has: () =>
      (has ??= keys.get().then(Boolean, () => {
        has = null;
        return false;
      })),
  };
  return keys;
}
