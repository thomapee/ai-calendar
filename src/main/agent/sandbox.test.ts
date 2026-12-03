import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { insideAny } from "./guard";
import { loadPi } from "./pi";
import { guardedPowerShell } from "./powershell";
import {
  commandLine,
  loadMxc,
  quoteArg,
  sandboxedOperations,
  sandboxEnv,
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
      },
      "T",
      "T\\trash-1",
      ["R", "T"],
    );
    expect(env).toEqual({
      Path: "C:\\python;C:\\Windows",
      PYTHONUTF8: "1",
      PYTHONNOUSERSITE: "1",
      MATPLOTLIBRC: "C:\\python\\matplotlibrc",
      TEMP: "T",
      TMP: "T",
      PYTHONPYCACHEPREFIX: path.join("T", "pycache"),
      MPLCONFIGDIR: path.join("T", "matplotlib"),
      AI_CALENDAR_TRASH: "T\\trash-1",
      AI_CALENDAR_ROOTS: "R;T",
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
      const bin = path.join(dir, "回收筒");
      for (const d of [root, outside, bin]) await mkdir(d, { recursive: true });
      await writeFile(path.join(outside, "secret.txt"), "SECRET");
      const trashed: string[] = [];
      const snapshots: [string, string][] = [];
      const pi = await loadPi();
      const tool = guardedPowerShell(
        pi,
        root,
        { dir: path.join(dir, "私人"), except: [] },
        undefined,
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
            trashItem: async (file) => {
              trashed.push(file);
              await rename(file, path.join(bin, path.basename(file)));
            },
            keep: (file) => insideAny(file, [path.join(root, "教材")]),
            snapshot: async (file) => {
              snapshots.push([file, await readFile(file, "utf8")]);
            },
          },
        ),
      );
      const shell = (command: string, timeout?: number) =>
        fauxToolCall(
          "powershell",
          timeout === undefined ? { command } : { command, timeout },
        );
      return { root, outside, bin, trashed, snapshots, tool, shell };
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

    it("sends Remove-Item to the Recycle Bin through the app, and moves and renames", async () => {
      const s = await setup();
      for (const f of ["a.txt", "b.txt", "c.txt"])
        await writeFile(path.join(s.root, f), f);
      await mkdir(path.join(s.root, "sub"));
      await mkdir(path.join(s.root, "教材"));
      await writeFile(path.join(s.root, "教材", "k.txt"), "k");
      const [removed, outside, moved, kept] = await runTools(
        [s.tool],
        [
          s.shell("Remove-Item a.txt; Test-Path a.txt"),
          s.shell(`Remove-Item '${path.join(s.outside, "secret.txt")}'`),
          s.shell(
            `Move-Item b.txt sub; Rename-Item sub\\b.txt d.txt; Get-ChildItem c.txt | Move-Item -Destination '${path.join(s.root, "sub")}'; (Get-ChildItem sub -Name) -join ','`,
          ),
          s.shell("Remove-Item 教材 -Recurse"),
        ],
      );
      expect(removed?.isError).toBe(false);
      expect(removed?.text).toContain("False");
      expect(s.trashed).toEqual([path.join(s.root, "a.txt")]);
      expect(await readdir(s.bin)).toEqual(["a.txt"]);
      expect(outside?.isError).toBe(true);
      expect(existsSync(path.join(s.outside, "secret.txt"))).toBe(true);
      expect(moved?.text).toContain("c.txt,d.txt");
      expect(kept?.isError).toBe(true);
      expect(existsSync(path.join(s.root, "教材", "k.txt"))).toBe(true);
    }, 120_000);

    it.skipIf(!existsSync(bundledPython))(
      "the bundled Python sends what it deletes to the Recycle Bin and keeps what it overwrites",
      async () => {
        const s = await setup();
        await writeFile(path.join(s.root, "舊.txt"), "舊");
        await writeFile(path.join(s.root, "改.txt"), "原本");
        await mkdir(path.join(s.root, "資料夾"));
        await writeFile(path.join(s.root, "資料夾", "x.txt"), "x");
        const script = [
          "import os, shutil",
          "os.remove('舊.txt')",
          "shutil.rmtree('資料夾')",
          "open('改.txt', 'w', encoding='utf-8').write('改過')",
          "open('新.txt', 'w', encoding='utf-8').write('新')",
          "print('ok')",
        ].join(";");
        const [ran] = await runTools(
          [s.tool],
          [s.shell(`& '${bundledPython}' -c "${script}"`)],
        );
        expect(ran?.text).toContain("ok");
        expect((await readdir(s.bin)).sort()).toEqual(["舊.txt", "資料夾"]);
        expect(s.snapshots).toEqual([[path.join(s.root, "改.txt"), "原本"]]);
        expect(await readFile(path.join(s.root, "改.txt"), "utf8")).toBe(
          "改過",
        );
      },
      120_000,
    );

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
