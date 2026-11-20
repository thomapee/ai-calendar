// @vitest-environment node
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_MODEL,
  GEMINI_VERSION,
  buildGeminiLaunch,
  type GeminiLaunchOptions,
} from "./launch";
import { agentDirs, geminiPaths } from "./paths";

const USER = "C:\\Users\\王小明";
const SHORT = "C:\\Users\\5C0B~1";
const RES = `${SHORT}\\AppData\\Local\\Programs\\ai-calendar\\resources`;
const DATA = `${SHORT}\\AppData\\Roaming\\AI日曆`;

/** Maps the 8.3 short user folder to its long name, as realpathSync.native does. */
const realpath = (p: string) => p.replace(SHORT, USER);

const ALLOWED = [
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "PATH",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
  "USERNAME",
  "COMPUTERNAME",
  "PSModulePath",
];
const ADDED = [
  "GEMINI_CLI_HOME",
  "GEMINI_CLI_NO_RELAUNCH",
  "GEMINI_SYSTEM_MD",
  "GEMINI_CLI_SYSTEM_SETTINGS_PATH",
  "GEMINI_CLI_SYSTEM_DEFAULTS_PATH",
  "TEMP",
  "TMP",
];

const paths = geminiPaths({
  packaged: true,
  resourcesPath: RES,
  desktopDir: "unused",
});
const dirs = agentDirs(DATA);
const includeDirs = [
  `${SHORT}\\Desktop`,
  `${SHORT}\\Documents`,
  `${SHORT}\\Downloads`,
];

const options = (
  over: Partial<GeminiLaunchOptions> = {},
): GeminiLaunchOptions => ({
  paths,
  dirs,
  workspace: `${SHORT}\\Documents\\AI日曆工作區`,
  includeDirs,
  baseEnv: {},
  realpath,
  ...over,
});

describe("buildGeminiLaunch", () => {
  it("pins version 0.68.0 and the model gemini-4-hydrogen", () => {
    expect(GEMINI_VERSION).toBe("0.68.0");
    expect(AGENT_MODEL).toBe("gemini-4-hydrogen");
  });

  it("passes only the allow-listed names, matched case-insensitively", () => {
    const baseEnv: NodeJS.ProcessEnv = {
      Path: "C:\\Windows\\system32",
      GEMINI_API_KEY: "real-key",
      GOOGLE_API_KEY: "real-key-2",
      GOOGLE_GEMINI_BASE_URL: "http://evil",
      HTTPS_PROXY: "http://proxy",
      NODE_OPTIONS: "--require x",
      ELECTRON_RUN_AS_NODE: "1",
      PLANNER_PROXY_TOKEN: "proxy-token",
      TEMP: "C:\\Temp",
    };
    for (const name of ALLOWED.filter((n) => n !== "PATH")) {
      baseEnv[name.toLowerCase()] = `value-of-${name}`;
    }
    const { env } = buildGeminiLaunch(options({ baseEnv }));
    expect(Object.keys(env).sort()).toEqual([...ALLOWED, ...ADDED].sort());
    expect(env.PATH).toBe("C:\\Windows\\system32");
    expect(env.ComSpec).toBe("value-of-ComSpec");
    for (const value of Object.values(env)) {
      expect(value).not.toContain("real-key");
      expect(value).not.toContain("proxy-token");
    }
  });

  it("leaves PowerShell 7 folders off PATH, so every student gets Windows PowerShell 5.1", () => {
    const pwsh7 = "C:\\Program Files\\PowerShell\\7";
    const { env } = buildGeminiLaunch(
      options({
        baseEnv: {
          Path: `C:\\Windows\\system32;${pwsh7};;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\;${pwsh7}\\`,
        },
        fileExists: (p) => p.toLowerCase().startsWith(pwsh7.toLowerCase()),
      }),
    );
    expect(env.PATH).toBe(
      "C:\\Windows\\system32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\",
    );
  });

  it("points Gemini CLI at its home, the persona and the system settings", () => {
    const { env } = buildGeminiLaunch(options());
    expect(env).toMatchObject({
      GEMINI_CLI_HOME: realpath(dirs.home),
      GEMINI_CLI_NO_RELAUNCH: "1",
      GEMINI_SYSTEM_MD: realpath(paths.personaFile),
      GEMINI_CLI_SYSTEM_SETTINGS_PATH: realpath(dirs.systemSettings),
      GEMINI_CLI_SYSTEM_DEFAULTS_PATH: path.join(
        realpath(dirs.home),
        "none",
        "system-defaults.json",
      ),
    });
  });

  it("args are exactly gemini.js, --acp, the model, the planner server, the admin policy and the included folders", () => {
    const launch = buildGeminiLaunch(options());
    expect(launch.command).toBe(realpath(paths.nodeExe));
    expect(launch.args).toEqual([
      realpath(paths.geminiJs),
      "--acp",
      "--model",
      "gemini-4-hydrogen",
      "--allowed-mcp-server-names",
      "planner",
      "--admin-policy",
      realpath(paths.policyDir),
      "--include-directories",
      includeDirs.map(realpath).join(","),
    ]);
    expect(launch.args.join(" ")).not.toMatch(/approval-mode|sandbox|fake/);
  });

  it("leaves out an included folder that does not exist", () => {
    const launch = buildGeminiLaunch(
      options({
        realpath: (p) => {
          if (p.endsWith("Downloads")) throw new Error("ENOENT");
          return realpath(p);
        },
      }),
    );
    expect(launch.args.at(-1)).toBe(
      [`${USER}\\Desktop`, `${USER}\\Documents`].join(","),
    );
  });

  it("skips and logs an included folder with a comma, which Gemini CLI would split in two", () => {
    const logs: string[] = [];
    const launch = buildGeminiLaunch(
      options({
        includeDirs: [
          `${SHORT}\\Desktop`,
          "C:\\Users\\Lee, Wang\\Documents",
          `${SHORT}\\Downloads`,
        ],
        log: (line) => logs.push(line),
      }),
    );
    const at = launch.args.indexOf("--include-directories");
    expect(launch.args.slice(at)).toEqual([
      "--include-directories",
      [`${USER}\\Desktop`, `${USER}\\Downloads`].join(","),
    ]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/comma/);
    // The folder name may hold the student's name; it stays out of the log.
    expect(logs[0]).not.toContain("Lee");
  });

  it("drops --include-directories when no included folder exists", () => {
    const launch = buildGeminiLaunch(options({ includeDirs: [] }));
    expect(launch.args).not.toContain("--include-directories");
  });

  it("cwd is the workspace's native real path", () => {
    expect(buildGeminiLaunch(options()).cwd).toBe(
      `${USER}\\Documents\\AI日曆工作區`,
    );
  });

  it("TEMP and TMP are <userData>\\tmp", () => {
    const { env } = buildGeminiLaunch(options());
    expect(env.TEMP).toBe(`${USER}\\AppData\\Roaming\\AI日曆\\tmp`);
    expect(env.TMP).toBe(`${USER}\\AppData\\Roaming\\AI日曆\\tmp`);
  });
});
