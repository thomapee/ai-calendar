// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ZIP, ZIP_SHA256, hashMismatch } from "./fetch-node.mjs";

describe("the pinned Node zip", () => {
  it("pins the SHA-256 of node-v24.20.0-win-x64.zip", () => {
    expect(ZIP).toBe("node-v24.20.0-win-x64.zip");
    expect(ZIP_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("accepts the pinned hash", () => {
    expect(hashMismatch(ZIP_SHA256)).toBeNull();
  });

  it("names both hashes on a mismatch", () => {
    const bad = "0".repeat(64);
    const message = hashMismatch(bad);
    expect(message).toContain(ZIP);
    expect(message).toContain(ZIP_SHA256);
    expect(message).toContain(bad);
  });
});
