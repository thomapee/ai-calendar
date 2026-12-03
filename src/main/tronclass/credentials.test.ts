import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Cipher } from "../store";
import { createCredentialStore } from "./credentials";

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

describe("createCredentialStore", () => {
  test("encrypts the password on disk and returns decrypted credentials", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tc-cred-"));
    const file = path.join(dir, "tronclass.json");
    const store = createCredentialStore(file, fakeCipher());

    expect(await store.username()).toBeNull();
    expect(await store.get()).toBeNull();

    await store.set({
      username: "  D1234567  ",
      password: "secret-password",
    });

    const raw = await readFile(file, "utf8");
    expect(raw).not.toContain("secret-password");
    expect(await store.username()).toBe("D1234567");
    expect(await store.get()).toEqual({
      username: "D1234567",
      password: "secret-password",
    });

    await store.clear();
    expect(await store.username()).toBeNull();
    expect(await store.get()).toBeNull();
  });

  test("a failed auto-login stops auto-fill until the account is saved again", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tc-cred-"));
    const file = path.join(dir, "tronclass.json");
    const store = createCredentialStore(file, fakeCipher());
    const account = {
      username: "u",
      password: "p",
    };
    await store.set(account);
    expect(await store.autoLoginAllowed()).toBe(true);

    // A mark for a password no longer saved (a new one was saved meanwhile) does nothing.
    await store.markAutoLogin(true, "old");
    expect(await store.autoLoginAllowed()).toBe(true);

    await store.markAutoLogin(true, "p");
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
        username: "u",
        password: "p",
      }),
    ).rejects.toThrow("無法安全保存");
  });
});
