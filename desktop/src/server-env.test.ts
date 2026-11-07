// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assertLaunchToken, serverEnv } from "./server-env";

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

describe("assertLaunchToken", () => {
  it("accepts a non-empty string", () => {
    expect(() => assertLaunchToken("abc")).not.toThrow();
  });

  it("rejects an empty or non-string token", () => {
    expect(() => assertLaunchToken("")).toThrow();
    expect(() => assertLaunchToken(undefined)).toThrow();
  });
});
