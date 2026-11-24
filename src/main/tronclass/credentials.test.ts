import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createCredentialStore,
  normalizeBaseUrl,
  type Cipher,
} from "./credentials";

function fakeCipher(available = true): Cipher {
  return {
    available: () => Promise.resolve(available),
    encrypt: (text) => Promise.resolve(Buffer.from(`enc:${text}`, "utf8")),
    decrypt: (buf) => {
      const s = buf.toString("utf8");
      if (!s.startsWith("enc:")) throw new Error("bad cipher");
      return Promise.resolve(s.slice(4));
    },
  };
}

describe("normalizeBaseUrl", () => {
  test("adds https:// when omitted and strips path/query", () => {
    expect(normalizeBaseUrl("eclass.school.edu.tw/user/index?x=1")).toBe(
      "https://eclass.school.edu.tw",
    );
    expect(normalizeBaseUrl("https://ilearn.fcu.edu.tw/login")).toBe(
      "https://ilearn.fcu.edu.tw",
    );
  });

  test("refuses plain http and empty strings", () => {
    expect(() => normalizeBaseUrl("http://eclass.school.edu.tw")).toThrow(
      "https://",
    );
    expect(() => normalizeBaseUrl("   ")).toThrow("請輸入學校 TronClass 網址");
    expect(() => normalizeBaseUrl("ftp://example.com")).toThrow();
  });
});

describe("createCredentialStore", () => {
  test("encrypts the password on disk and returns decrypted credentials", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tc-cred-"));
    const file = path.join(dir, "tronclass.json");
    const store = createCredentialStore(file, fakeCipher());

    expect(await store.meta()).toBeNull();
    expect(await store.get()).toBeNull();

    await store.set({
      baseUrl: "ilearn.school.edu.tw/user/index",
      username: "  D1234567  ",
      password: "secret-password",
    });

    const raw = await readFile(file, "utf8");
    expect(raw).not.toContain("secret-password");
    expect(await store.meta()).toEqual({
      baseUrl: "https://ilearn.school.edu.tw",
      username: "D1234567",
    });
    expect(await store.get()).toEqual({
      baseUrl: "https://ilearn.school.edu.tw",
      username: "D1234567",
      password: "secret-password",
    });

    await store.clear();
    expect(await store.meta()).toBeNull();
    expect(await store.get()).toBeNull();
  });

  test("a failed auto-login stops auto-fill until the account is saved again", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tc-cred-"));
    const file = path.join(dir, "tronclass.json");
    const store = createCredentialStore(file, fakeCipher());
    const account = {
      baseUrl: "https://ilearn.school.edu.tw",
      username: "u",
      password: "p",
    };
    await store.set(account);
    expect(await store.autoLoginAllowed()).toBe(true);

    await store.markAutoLoginFailed();
    // Persisted: a new store on the same file (an app restart) still holds back.
    expect(
      await createCredentialStore(file, fakeCipher()).autoLoginAllowed(),
    ).toBe(false);
    expect(await store.get()).toEqual(account);

    await store.set(account);
    expect(await store.autoLoginAllowed()).toBe(true);
  });

  test("refuses to save when safeStorage is unavailable", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tc-cred-"));
    const store = createCredentialStore(
      path.join(dir, "tronclass.json"),
      fakeCipher(false),
    );
    await expect(
      store.set({
        baseUrl: "https://ilearn.school.edu.tw",
        username: "u",
        password: "p",
      }),
    ).rejects.toThrow("無法安全保存");
  });
});
