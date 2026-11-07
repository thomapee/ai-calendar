// @vitest-environment node
import { describe, expect, it } from "vitest";
import { checkKeyFormat } from "./key-format";

const BAD = { ok: false, error: "金鑰格式不正確" };

describe("checkKeyFormat", () => {
  it("accepts a 35-character sk- key and trims it", () => {
    const key = "sk-" + "a".repeat(32);
    expect(key).toHaveLength(35);
    expect(checkKeyFormat(`  ${key}\n`)).toEqual({ ok: true, key });
  });

  it("rejects spaces, short, long and non-ASCII values", () => {
    expect(
      checkKeyFormat("sk-" + "a".repeat(10) + " " + "b".repeat(10)),
    ).toEqual(BAD);
    expect(checkKeyFormat("a".repeat(10))).toEqual(BAD);
    expect(checkKeyFormat("a".repeat(201))).toEqual(BAD);
    expect(checkKeyFormat("sk-" + "金".repeat(30))).toEqual(BAD);
  });

  it("accepts the 20 and 200 character boundaries", () => {
    expect(checkKeyFormat("a".repeat(20)).ok).toBe(true);
    expect(checkKeyFormat("a".repeat(200)).ok).toBe(true);
  });
});
