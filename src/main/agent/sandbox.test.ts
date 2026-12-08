import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { loadPi } from "./pi";
import { powershellTool } from "./powershell";
import {
  commandLine,
  emptyOnce,
  loadMxc,
  quoteArg,
  sandboxedOperations,
  sandboxEnv,
  UTF8_OUTPUT_PREFIX,
  WINDOWS_POWERSHELL_EXIT_SUFFIX,
} from "./sandbox";
import { runTools } from "./tools/test-run";

const run = promisify(execFile);

describe("quoteArg", () => {
  it("quotes as Node does, so the program reads back each argument", async () => {
    const args = [
      "plain",
      "two words",
      'say "hi"',
      "C:\\Program Files\\x\\",
      'a\\"b',
      "",
      "中文 路徑\\",
      "line\nbreak",
    ];
    const script =
      "process.stdout.write(JSON.stringify(process.argv.slice(1)))";
    // Verbatim: the arguments go to CreateProcess exactly as quoteArg wrote them.
    const { stdout } = await run(
      process.execPath,
      ["-e", script, ...args].map(quoteArg),
      { encoding: "utf8", windowsVerbatimArguments: true },
    );
    expect(JSON.parse(stdout)).toEqual(args);
  });

  it("leaves simple arguments alone and wraps the rest", () => {
    expect(quoteArg("-NoProfile")).toBe("-NoProfile");
    expect(quoteArg("a b")).toBe('"a b"');
    expect(quoteArg('x"y')).toBe('"x\\"y"');
    expect(quoteArg("C:\\a b\\")).toBe('"C:\\a b\\\\"');
    expect(quoteArg("")).toBe('""');
  });

  it("puts around a command what Pi's own PowerShell does, as Pi writes it", async () => {
    // Copied from Pi, which does not export them: an upgrade that changes them fails here.
    const pi = await readFile(
      path.resolve(
        "node_modules/@earendil-works/pi-coding-agent/dist/core/tools/powershell.js",
      ),
      "utf8",
    );
    expect(pi).toContain(JSON.stringify(UTF8_OUTPUT_PREFIX));
    expect(pi).toContain(
      `'${WINDOWS_POWERSHELL_EXIT_SUFFIX.replaceAll("\n", "\\n")}'`,
    );
  });

  it("runs the command as Pi would, with 5.1's exit code fix", () => {
    const line = commandLine(
      { shell: "C:\\Windows\\powershell.exe", args: ["-Command"] },
      "Get-Date",
    );
    expect(line.startsWith("C:\\Windows\\powershell.exe -Command ")).toBe(true);
    expect(line).toContain("OutputEncoding");
    expect(line).toContain("NativeCommandError");
    expect(
      commandLine({ shell: "C:\\pwsh\\pwsh.exe", args: [] }, "x"),
    ).not.toContain("NativeCommandError");
  });
});

describe("sandboxEnv", () => {
  it("keeps PATH and the Python settings and moves caches into the container's folder", () => {
    const env = sandboxEnv(
      {
        Path: "C:\\python;C:\\Windows",
        PYTHONUTF8: "1",
        PYTHONNOUSERSITE: "1",
        MATPLOTLIBRC: "C:\\python\\matplotlibrc",
        PYTHONPYCACHEPREFIX: "C:\\Users\\x\\AppData\\Roaming\\AI日曆\\pycache",
        APPDATA: "C:\\Users\\x\\AppData\\Roaming",
        USERPROFILE: "C:\\Users\\x",
        AI_CALENDAR_ROOT: "R",
      },
      "T",
      ["R", "T"],
    );
    expect(env).toEqual({
      Path: "C:\\python;C:\\Windows",
      PYTHONUTF8: "1",
      PYTHONNOUSERSITE: "1",
      MATPLOTLIBRC: "C:\\python\\matplotlibrc",
      PYTHONPYCACHEPREFIX: path.join("T", "pycache"),
      MPLCONFIGDIR: path.join("T", "matplotlib"),
      AI_CALENDAR_ROOT: "R",
      AI_CALENDAR_ROOTS: "R;T",
      AI_CALENDAR_TEMP: "T",
    });
  });
});

const mxc = await loadMxc();

const bundledPython = path.resolve("build", "python", "python.exe");
const windowsPowerShell = path.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);

// Pi's choice (PowerShell 7 where it is installed) and Windows PowerShell 5.1, which most
// students have alone.
describe.skipIf(!mxc).each(["Pi's PowerShell", "Windows PowerShell 5.1"])(
  "%s in an MXC container",
  (which) => {
    async function setup() {
      const dir = await mkdtemp(path.join(os.tmpdir(), "sandbox-"));
      const root = path.join(dir, "工作");
      const outside = path.join(dir, "外面");
      for (const d of [root, outside]) await mkdir(d, { recursive: true });
      await writeFile(path.join(outside, "secret.txt"), "SECRET");
      const pi = await loadPi();
      const tool = powershellTool(
        pi,
        root,
        sandboxedOperations(
          mxc!,
          () =>
            which === "Windows PowerShell 5.1"
              ? { ...pi.getPowerShellConfig(), shell: windowsPowerShell }
              : pi.getPowerShellConfig(),
          {
            root,
            readonly: existsSync(bundledPython)
              ? [path.dirname(bundledPython)]
              : [],
            denied: [],
            temp: path.join(dir, "temp"),
          },
        ),
      );
      const shell = (command: string, timeout?: number) =>
        fauxToolCall(
          "powershell",
          timeout === undefined ? { command } : { command, timeout },
        );
      return { root, outside, tool, shell };
    }

    it("reads and writes the 工作資料夾 and nothing outside it", async () => {
      const s = await setup();
      const [inside, secret, write] = await runTools(
        [s.tool],
        [
          s.shell("Set-Content 報告.txt '中文內容'; Get-Content 報告.txt"),
          s.shell(`Get-Content '${path.join(s.outside, "secret.txt")}'`),
          s.shell(`Set-Content '${path.join(s.outside, "x.txt")}' hi`),
        ],
      );
      expect(inside?.text).toContain("中文內容");
      expect(existsSync(path.join(s.root, "報告.txt"))).toBe(true);
      expect(secret?.text).not.toContain("SECRET");
      expect(secret?.text).toMatch(/denied|拒絕/i);
      expect(write?.isError).toBe(true);
      expect(existsSync(path.join(s.outside, "x.txt"))).toBe(false);
    }, 120_000);

    it("keeps what one command leaves in TEMP for the next", async () => {
      const s = await setup();
      const [, read] = await runTools(
        [s.tool],
        [
          s.shell("Set-Content \"$env:TEMP\\notes.txt\" 'kept'; $env:TEMP"),
          s.shell('Get-Content "$env:TEMP\\notes.txt"'),
        ],
      );
      expect(read?.isError).toBe(false);
      expect(read?.text).toContain("kept");
    }, 120_000);

    it("moves what Remove-Item removes into 垃圾桶, and moves and renames", async () => {
      const s = await setup();
      for (const f of ["a.txt", "b.txt", "c.txt"])
        await writeFile(path.join(s.root, f), f);
      await mkdir(path.join(s.root, "sub"));
      const [removed, outside, moved] = await runTools(
        [s.tool],
        [
          s.shell(
            "Remove-Item a.txt; Test-Path a.txt; (Get-ChildItem -Recurse -File 垃圾桶).Name",
          ),
          s.shell(`Remove-Item '${path.join(s.outside, "secret.txt")}'`),
          s.shell(
            `Move-Item b.txt sub; Rename-Item sub\\b.txt d.txt; Get-ChildItem c.txt | Move-Item -Destination '${path.join(s.root, "sub")}'; (Get-ChildItem sub -Name) -join ','`,
          ),
        ],
      );
      expect(removed?.isError).toBe(false);
      expect(removed?.text).toContain("False");
      expect(removed?.text).toContain("a.txt");
      expect(outside?.isError).toBe(true);
      expect(existsSync(path.join(s.outside, "secret.txt"))).toBe(true);
      expect(moved?.text).toContain("c.txt,d.txt");
    }, 120_000);

    it("stops a command at its timeout", async () => {
      const s = await setup();
      const [timedOut] = await runTools(
        [s.tool],
        [s.shell("Start-Sleep -Seconds 20", 2)],
      );
      expect(timedOut?.isError).toBe(true);
      expect(timedOut?.text).toContain("timed out after 2 seconds");
    }, 60_000);
  },
);

test("the scratch folder is emptied before the first command of a run, and only then", async () => {
  const temp = path.join(
    await mkdtemp(path.join(os.tmpdir(), "scratch-")),
    "shell",
  );
  await mkdir(temp);
  await writeFile(path.join(temp, "old.txt"), "");
  await Promise.all([emptyOnce(temp), emptyOnce(temp)]);
  expect(existsSync(path.join(temp, "old.txt"))).toBe(false);
  await mkdir(temp);
  await writeFile(path.join(temp, "new.txt"), "");
  await emptyOnce(temp);
  expect(existsSync(path.join(temp, "new.txt"))).toBe(true);
});
