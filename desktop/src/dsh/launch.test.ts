import { describe, expect, it } from "vitest";
import { buildDshLaunch, parseDshUrl, type DshLaunchOptions } from "./launch";

const USER = "C:\\Users\\王小明";
const SHORT = "C:\\Users\\5C0B~1";
const DATA = `${SHORT}\\AppData\\Roaming\\學習排程`;

/** Maps the 8.3 short user folder to its long name, as realpathSync.native does. */
const realpath = (p: string) => p.replace(SHORT, USER);

const options = (over: Partial<DshLaunchOptions> = {}): DshLaunchOptions => ({
  nodeExe: `${SHORT}\\AppData\\Local\\Programs\\student-planner\\resources\\node\\node.exe`,
  binJs: `${SHORT}\\AppData\\Local\\Programs\\student-planner\\resources\\dsh\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js`,
  overlay: `${SHORT}\\AppData\\Local\\Programs\\student-planner\\resources\\dsh-config\\planner.patch.yml`,
  home: `${DATA}\\dsh-home`,
  agentsHome: `${DATA}\\dsh-agents`,
  cwd: `${DATA}\\dsh-cwd`,
  port: 41234,
  llmBase: "http://127.0.0.1:40000/llm",
  proxyToken: "proxy-token",
  mcpUrl: "http://127.0.0.1:40000/mcp",
  mcpToken: "mcp-token",
  hostUrl: "http://127.0.0.1:40001",
  hostToken: "host-token",
  workspace: `${USER}\\Documents\\學習排程工作區`,
  protectedDirs: [`${USER}\\AppData\\Roaming\\學習排程`, `${DATA}\\dsh-home`],
  baseEnv: {},
  gateInstance: "nonce-1",
  realpath,
  ...over,
});

describe("buildDshLaunch", () => {
  it("resolves bin.js, the home and the cwd by their native real paths", () => {
    const launch = buildDshLaunch(options());
    expect(launch.args[0]).toBe(
      `${USER}\\AppData\\Local\\Programs\\student-planner\\resources\\dsh\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js`,
    );
    expect(launch.env.DSH_HOME).toBe(
      `${USER}\\AppData\\Roaming\\學習排程\\dsh-home`,
    );
    expect(launch.cwd).toBe(`${USER}\\AppData\\Roaming\\學習排程\\dsh-cwd`);
    expect(launch.env.DSH_AGENTS_HOME).toBe(
      `${USER}\\AppData\\Roaming\\學習排程\\dsh-agents`,
    );
    expect(launch.command).toBe(
      `${USER}\\AppData\\Local\\Programs\\student-planner\\resources\\node\\node.exe`,
    );
  });

  it("puts the launcher's --profile and --patch before the web app's flags", () => {
    // dsh's launcher passes everything from its first unknown flag on to the app, so a
    // --patch after --no-open would never reach the launcher.
    expect(buildDshLaunch(options()).args.slice(1)).toEqual([
      "--profile",
      "web",
      "--patch",
      `${USER}\\AppData\\Local\\Programs\\student-planner\\resources\\dsh-config\\planner.patch.yml`,
      "--no-open",
      "--port",
      "41234",
    ]);
  });

  it("gives dsh the proxy token as its only model key", () => {
    const { env } = buildDshLaunch(options());
    expect(env.DEEPSEEK_API_KEY).toBe("proxy-token");
    expect(env.DEEPSEEK_BASE_URL).toBe("http://127.0.0.1:40000/llm/anthropic");
    expect(env.DSH_TELEMETRY_DISABLED).toBe("1");
  });

  it("sets the planner names the overlay and the gate read", () => {
    const { env } = buildDshLaunch(options());
    expect(env).toMatchObject({
      PLANNER_LLM_BASE: "http://127.0.0.1:40000/llm",
      PLANNER_MCP_URL: "http://127.0.0.1:40000/mcp",
      PLANNER_MCP_TOKEN: "mcp-token",
      PLANNER_HOST_URL: "http://127.0.0.1:40001",
      PLANNER_HOST_TOKEN: "host-token",
      PLANNER_WORKSPACE: `${USER}\\Documents\\學習排程工作區`,
      PLANNER_GATE_INSTANCE: "nonce-1",
    });
    expect(JSON.parse(String(env.PLANNER_PROTECTED_DIRS))).toEqual([
      `${USER}\\AppData\\Roaming\\學習排程`,
      `${DATA}\\dsh-home`,
    ]);
  });

  it("passes through only the allow-listed names, matching them case-insensitively", () => {
    const { env } = buildDshLaunch(
      options({
        baseEnv: {
          Path: "C:\\Windows\\system32",
          SystemRoot: "C:\\Windows",
          TEMP: "C:\\Temp",
          DEEPSEEK_API_KEY: "real",
          PLANNER_LAUNCH_TOKEN: "launch",
          NODE_OPTIONS: "--require evil.js",
          ELECTRON_RUN_AS_NODE: "1",
        },
      }),
    );
    expect(env.PATH).toBe("C:\\Windows\\system32");
    expect(env.SystemRoot).toBe("C:\\Windows");
    expect(env.TEMP).toBe("C:\\Temp");
    expect(env.DEEPSEEK_API_KEY).toBe("proxy-token");
    expect(Object.values(env)).not.toContain("real");
    expect(Object.values(env)).not.toContain("launch");
    expect(env).not.toHaveProperty("PLANNER_LAUNCH_TOKEN");
    expect(env).not.toHaveProperty("NODE_OPTIONS");
    expect(env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
  });

  it("lets nothing from baseEnv override a name it sets", () => {
    const { env } = buildDshLaunch(
      options({ baseEnv: { DSH_HOME: "C:\\elsewhere", APPDATA: "C:\\a" } }),
    );
    expect(env.DSH_HOME).toBe(`${USER}\\AppData\\Roaming\\學習排程\\dsh-home`);
    expect(env.APPDATA).toBe("C:\\a");
  });
});

describe("parseDshUrl", () => {
  it("accepts dsh's loopback URL line", () => {
    expect(parseDshUrl("dsh web: http://127.0.0.1:41234/?token=abc\n")).toBe(
      "http://127.0.0.1:41234/?token=abc",
    );
    expect(parseDshUrl("dsh web: http://127.0.0.1:41234/")).toBe(
      "http://127.0.0.1:41234/",
    );
  });

  it("refuses anything else", () => {
    for (const line of [
      "dsh web: listening on 0.0.0.0 over plain HTTP; restrict this port",
      "dsh web: opening the default browser; pass --no-open to disable",
      "dsh web: http://localhost:41234/?token=abc",
      "dsh web: https://127.0.0.1:41234/",
      "dsh web: http://127.0.0.1/",
      "dsh web: http://127.0.0.1:99999/",
      "dsh web: http://127.0.0.1:41234@evil.example/",
      "dsh web: http://127.0.0.1.evil.example:41234/",
      "x dsh web: http://127.0.0.1:41234/",
      "dsh web: http://127.0.0.1:41234/ trailing",
      "",
    ]) {
      expect(parseDshUrl(line), line).toBeNull();
    }
  });
});
