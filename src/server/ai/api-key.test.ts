// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { getApiKey } from "./api-key";

const SLOT = Symbol.for("planner.apiKey");
const slot = globalThis as Record<symbol, unknown>;
const asEnv = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

afterEach(() => {
  delete slot[SLOT];
});

describe("getApiKey", () => {
  it("prefers the runtime key over the env key", () => {
    slot[SLOT] = "  sk-runtime  ";
    expect(getApiKey(asEnv({ GEMINI_API_KEY: "sk-env" }))).toBe("sk-runtime");
  });

  it("falls back to env when the runtime key is blank or not a string", () => {
    const env = asEnv({ GEMINI_API_KEY: " sk-env " });
    slot[SLOT] = "   ";
    expect(getApiKey(env)).toBe("sk-env");
    slot[SLOT] = null;
    expect(getApiKey(env)).toBe("sk-env");
  });

  it("ignores DEEPSEEK_API_KEY", () => {
    expect(getApiKey(asEnv({ DEEPSEEK_API_KEY: "sk-old" }))).toBe("");
  });

  it("returns an empty string when neither is set", () => {
    expect(getApiKey(asEnv({}))).toBe("");
  });
});
