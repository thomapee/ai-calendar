import { ActionError } from "../actions";
import { secretFile, type Cipher } from "../store";

export type TronClassCredentials = { username: string; password: string };

export type CredentialStore = {
  get(): Promise<TronClassCredentials | null>;
  /** The saved account name, without decrypting the password. */
  username(): Promise<string | null>;
  set(input: TronClassCredentials): Promise<void>;
  clear(): Promise<void>;
  canStore(): Promise<boolean>;
  /** False after the saved password was auto-submitted and did not sign in. */
  autoLoginAllowed(): Promise<boolean>;
  /** Cleared only by `set`: signing in by hand says nothing about the saved password. */
  markAutoLoginFailed(): Promise<void>;
};

/**
 * The NCUE account in one JSON file, the password encrypted with `cipher` (Electron
 * `safeStorage`). Refuses to save when encryption is unavailable.
 */
export function createCredentialStore(
  file: string,
  cipher: Cipher,
): CredentialStore {
  const secrets = secretFile(file, cipher);
  const username = async () => {
    const { username: name, password } = await secrets.read();
    return typeof name === "string" && typeof password === "string"
      ? name
      : null;
  };

  return {
    canStore: () => secrets.available(),
    username,

    // Kept until the account is saved again, so a school SSO is not locked by retries.
    autoLoginAllowed: async () =>
      (await secrets.read()).autoLoginFailed !== true,
    markAutoLoginFailed: () =>
      secrets.write(async () => {
        const stored = await secrets.read();
        return Object.keys(stored).length > 0
          ? { ...stored, autoLoginFailed: true }
          : null;
      }),

    get: async () => {
      const name = await username();
      const password = await secrets.open((await secrets.read()).password);
      return name !== null && password ? { username: name, password } : null;
    },

    set: async (input) => {
      const name = input.username.trim();
      if (!name) throw new ActionError("請輸入 TronClass 帳號");
      if (!input.password) throw new ActionError("請輸入 TronClass 密碼");
      if (!(await secrets.available()))
        throw new ActionError("這台電腦無法安全保存帳號密碼");
      const password = await secrets.seal(input.password);
      await secrets.write(() => ({ username: name, password }));
    },

    clear: () => secrets.write(() => null),
  };
}
