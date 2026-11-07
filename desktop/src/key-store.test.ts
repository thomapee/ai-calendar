// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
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

import { load } from "./key-store";

describe("load", () => {
  beforeEach(() => {
    fake.userData = mkdtempSync(path.join(tmpdir(), "planner-key-"));
    writeFileSync(path.join(fake.userData, "deepseek-key.bin"), "blob");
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
