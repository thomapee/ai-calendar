import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createKeys, type Cipher } from "./keys";

const fakeCipher = (available = true): Cipher => ({
  available: () => Promise.resolve(available),
  encrypt: (s) =>
    Promise.resolve(Buffer.from([...s].reverse().join(""), "utf8")),
  decrypt: (b) => Promise.resolve([...b.toString("utf8")].reverse().join("")),
});

async function tempFile() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "keys-"));
  return path.join(dir, "keys.json");
}

describe("keys", () => {
  it("stores a key encrypted and reads it back", async () => {
    const file = await tempFile();
    const keys = createKeys(file, fakeCipher());
    await keys.set("google", "  AIza-secret  ");
    expect(await keys.get("google")).toBe("AIza-secret");
    expect(await readFile(file, "utf8")).not.toContain("AIza-secret");
    expect(await keys.status()).toEqual({ google: true });
  });

  it("removes a key", async () => {
    const keys = createKeys(await tempFile(), fakeCipher());
    await keys.set("google", "k");
    await keys.remove("google");
    expect(await keys.get("google")).toBeNull();
    expect(await keys.status()).toEqual({});
  });

  it("refuses to save without encryption instead of saving plain text", async () => {
    const file = await tempFile();
    const keys = createKeys(file, fakeCipher(false));
    await expect(keys.set("google", "k")).rejects.toThrow(
      "這台電腦無法安全保存金鑰",
    );
    await expect(readFile(file)).rejects.toThrow();
  });

  it("refuses an empty key", async () => {
    const keys = createKeys(await tempFile(), fakeCipher());
    await expect(keys.set("google", "  ")).rejects.toThrow("請貼上 API 金鑰");
  });

  it("does not count a key that can no longer be decrypted", async () => {
    const file = await tempFile();
    await writeFile(file, JSON.stringify({ google: "AAAA" }), "utf8");
    const keys = createKeys(file, {
      ...fakeCipher(),
      decrypt: () => Promise.reject(new Error("bad")),
    });
    expect(await keys.status()).toEqual({});
  });

  it("reads a corrupt file as no keys", async () => {
    const file = await tempFile();
    await writeFile(file, "{not json", "utf8");
    const keys = createKeys(file, fakeCipher());
    expect(await keys.status()).toEqual({});
    expect(await keys.get("google")).toBeNull();
  });
});
