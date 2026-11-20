// @vitest-environment node
import { describe, expect, it } from "vitest";
import { serverEnv } from "./server-env";

describe("serverEnv", () => {
  it("returns exactly the contract keys and drops secrets and Electron flags", () => {
    const env = serverEnv({
      port: 5123,
      token: "tok",
      dbPath: "C:/u/planner.db",
      baseEnv: {
        DEEPSEEK_API_KEY: "real",
        DEEPSEEK_BASE_URL: "https://x.test",
        ELECTRON_RUN_AS_NODE: "1",
        SystemRoot: "C:/Windows",
        windir: "C:/Windows",
        TEMP: "C:/t",
        TMP: "C:/t",
        PATH: "C:/bin",
        OTHER: "x",
      },
    });
    expect(Object.keys(env).sort()).toEqual(
      [
        "HOSTNAME",
        "NODE_ENV",
        "PATH",
        "PLANNER_DB_PATH",
        "PLANNER_LAUNCH_TOKEN",
        "PORT",
        "SystemRoot",
        "TEMP",
        "TMP",
        "windir",
      ].sort(),
    );
    expect(env).toMatchObject({
      PORT: "5123",
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
      PLANNER_LAUNCH_TOKEN: "tok",
      PLANNER_DB_PATH: "C:/u/planner.db",
    });
  });

  it("omits allow-listed keys the base env lacks", () => {
    const env = serverEnv({
      port: 1,
      token: "t",
      dbPath: "d",
      baseEnv: { PATH: "p" },
    });
    expect(env).not.toHaveProperty("TEMP");
    expect(env.PATH).toBe("p");
  });
});

describe("serverEnv PLANNER_MCP_TOKEN", () => {
  const base = { port: 1, token: "t", dbPath: "d", baseEnv: {} };

  it("is passed only when given", () => {
    expect(serverEnv(base)).not.toHaveProperty("PLANNER_MCP_TOKEN");
    expect(serverEnv({ ...base, mcpToken: "m" }).PLANNER_MCP_TOKEN).toBe("m");
  });
});

describe("serverEnv PLANNER_PROXY_TOKEN", () => {
  const base = { port: 1, token: "t", dbPath: "d", baseEnv: {} };

  it("is passed only when given", () => {
    expect(serverEnv(base)).not.toHaveProperty("PLANNER_PROXY_TOKEN");
    expect(serverEnv({ ...base, proxyToken: "p" }).PLANNER_PROXY_TOKEN).toBe(
      "p",
    );
  });

  it("never passes PLANNER_LLM_UPSTREAM from the base env", () => {
    const env = serverEnv({
      ...base,
      baseEnv: { PLANNER_LLM_UPSTREAM: "http://evil.test" },
    });
    expect(env).not.toHaveProperty("PLANNER_LLM_UPSTREAM");
  });
});

describe("serverEnv test-only names (ruling R1)", () => {
  const base = { port: 1, token: "t", dbPath: "d" };
  const testEnv = {
    PLANNER_LLM_UPSTREAM: "http://127.0.0.1:9/mock",
    PLANNER_FAKE_NOW: "2026-11-12T14:00:00+08:00",
    PLANNER_EVAL: "1",
  };

  it("passes the upstream, fake clock and eval flag only with the test hooks", () => {
    const env = serverEnv({ ...base, baseEnv: testEnv, testHooks: true });
    expect(env).toMatchObject(testEnv);
  });

  it("never passes them without the test hooks", () => {
    for (const testHooks of [undefined, false]) {
      const env = serverEnv({ ...base, baseEnv: testEnv, testHooks });
      for (const name of Object.keys(testEnv))
        expect(env).not.toHaveProperty(name);
    }
  });

  it("drops GEMINI_API_KEY and GEMINI_BASE_URL from the base env", () => {
    for (const testHooks of [undefined, true]) {
      const env = serverEnv({
        ...base,
        baseEnv: {
          ...testEnv,
          GEMINI_API_KEY: "real",
          GEMINI_BASE_URL: "https://x.test",
        },
        testHooks,
      });
      expect(env).not.toHaveProperty("GEMINI_API_KEY");
      expect(env).not.toHaveProperty("GEMINI_BASE_URL");
    }
  });

  it("still drops secrets with the test hooks on", () => {
    const env = serverEnv({
      ...base,
      baseEnv: { ...testEnv, DEEPSEEK_API_KEY: "real", OTHER: "x" },
      testHooks: true,
    });
    expect(env).not.toHaveProperty("DEEPSEEK_API_KEY");
    expect(env).not.toHaveProperty("OTHER");
  });
});
