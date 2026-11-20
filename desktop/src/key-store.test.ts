// @vitest-environment node
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  userData: "",
  safeStorage: {
    decryptStringAsync: vi.fn(),
    encryptStringAsync: vi.fn(),
    isAsyncEncryptionAvailable: vi.fn(),
  },
}));

vi.mock("electron", () => ({
  app: { getPath: () => fake.userData },
  safeStorage: fake.safeStorage,
}));

import { load, save } from "./key-store";

describe("load", () => {
  beforeEach(() => {
    fake.userData = mkdtempSync(path.join(tmpdir(), "planner-key-"));
    writeFileSync(path.join(fake.userData, "gemini-key.bin"), "blob");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("returns the decrypted key even when re-encrypting it fails", async () => {
    fake.safeStorage.decryptStringAsync.mockResolvedValue({
      result: "sk-decrypted",
      shouldReEncrypt: true,
    });
    fake.safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(true);
    fake.safeStorage.encryptStringAsync.mockRejectedValue(new Error("boom"));

    await expect(load()).resolves.toBe("sk-decrypted");
    expect(fake.safeStorage.encryptStringAsync).toHaveBeenCalledWith(
      "sk-decrypted",
    );
  });

  it("returns null when the stored key cannot be decrypted", async () => {
    fake.safeStorage.decryptStringAsync.mockRejectedValue(new Error("bad"));
    await expect(load()).resolves.toBeNull();
  });
});

describe("key file", () => {
  beforeEach(() => {
    fake.userData = mkdtempSync(path.join(tmpdir(), "planner-key-"));
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("stores the key in gemini-key.bin", async () => {
    fake.safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(true);
    fake.safeStorage.encryptStringAsync.mockResolvedValue(Buffer.from("enc"));
    await save("AIza-test-key-0123456789");
    expect(existsSync(path.join(fake.userData, "gemini-key.bin"))).toBe(true);
    expect(existsSync(path.join(fake.userData, "deepseek-key.bin"))).toBe(
      false,
    );
  });

  it("load removes a leftover deepseek-key.bin and reports no key", async () => {
    const old = path.join(fake.userData, "deepseek-key.bin");
    writeFileSync(old, "old-blob");
    fake.safeStorage.decryptStringAsync.mockClear();
    await expect(load()).resolves.toBeNull();
    expect(existsSync(old)).toBe(false);
    expect(fake.safeStorage.decryptStringAsync).not.toHaveBeenCalled();
  });
});
