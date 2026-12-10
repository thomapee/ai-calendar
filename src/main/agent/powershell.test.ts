import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { loadPi } from "./pi";
import {
  DEFAULT_TIMEOUT,
  documentRefusal,
  MAX_LINE,
  powershellTool,
  MAX_TIMEOUT,
  PRELUDE,
  READ_INSTEAD,
  shortLines,
  timeoutOf,
} from "./powershell";
import { runTools } from "./tools/test-run";

describe("helpers", () => {
  it("gives a default timeout and caps the model's", () => {
    expect(timeoutOf(undefined)).toBe(DEFAULT_TIMEOUT);
    expect(timeoutOf(0)).toBe(DEFAULT_TIMEOUT);
    expect(timeoutOf(30)).toBe(30);
    expect(timeoutOf(99999)).toBe(MAX_TIMEOUT);
  });

  it("sends reading a document as text to read, and lets other commands run", () => {
    for (const command of [
      'Select-String -Path "教材\\書.html" -Pattern "期末"',
      "Get-Content 報告.docx",
      "gc a.pdf | Select-Object -First 5",
      "Get-ChildItem *.pdf; cat 講義.pptx",
      "python -c \"t = open(r'教材\\書.html', encoding='utf-8').read()\"",
      "python -c \"import fitz; d = fitz.open('04.pdf')\"",
      "python -c \"print(open('書.htm').read())\"",
      "python -c \"from pathlib import Path; t = Path('書.html').read_text('utf-8')\"",
    ])
      expect(documentRefusal(command), command).toBe(READ_INSTEAD);
    for (const command of [
      "Get-Content notes.txt",
      "Get-ChildItem 教材 -Filter *.pdf",
      'Copy-Item a.docx "產出\\a.docx"',
      "python make_poster.py",
      "python -c \"import fitz; d = fitz.open(); d.new_page(); d.save('out.pdf')\"",
      // Writing the HTML page export_pdf prints.
      "python -c \"open(r'產出\\海報.html', 'w', encoding='utf-8').write(page)\"",
      "Set-Content 海報.html $page",
      // A text file read, and a document written, in another step.
      "Get-Content notes.txt; python make_report.py report.docx",
      "Get-Content template.txt | Set-Content out.html",
      "cat data.csv > index.html",
    ])
      expect(documentRefusal(command), command).toBeNull();
  });

  it("cuts a long line and leaves the others as they are", () => {
    const long = "A".repeat(MAX_LINE + 500);
    expect(shortLines(`短\n${long}\n尾`).split("\n")).toEqual([
      "短",
      `${"A".repeat(MAX_LINE)}…（這行共 ${MAX_LINE + 500} 字，後面省略）`,
      "尾",
    ]);
    // Never between the two halves of an emoji.
    const emoji = `${"A".repeat(MAX_LINE - 1)}😀${"A".repeat(10)}`;
    expect(shortLines(emoji)).toMatch(new RegExp(`^A{${MAX_LINE - 1}}…`));
  });
});

const run = promisify(execFile);
const pwsh = path.join(
  process.env.ProgramFiles ?? "C:\\Program Files",
  "PowerShell",
  "7",
  "pwsh.exe",
);
const shells = ["powershell.exe", ...(existsSync(pwsh) ? [pwsh] : [])];

describe.each(shells)("the prelude in %s", (shell) => {
  it("moves what Remove-Item removes into 垃圾桶 the way Remove-Item would, and writes UTF-8", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "prelude-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "outside-"));
    const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
${PRELUDE}
$r = [ordered]@{}
New-Item -ItemType File ro.txt | Out-Null
Set-ItemProperty ro.txt IsReadOnly $true
Remove-Item ro.txt -ErrorAction SilentlyContinue -ErrorVariable e1
$r.readOnly = @((Test-Path ro.txt), "$e1")
New-Item -ItemType Directory 課/d | Out-Null
New-Item -ItemType File 課/d/a.txt | Out-Null
rm 課/d -ErrorAction SilentlyContinue -ErrorVariable e2
$r.children = @((Test-Path 課/d), "$e2")
Remove-Item missing.txt -ErrorAction SilentlyContinue -ErrorVariable e3
$r.missing = [bool]$e3
del 課/d -Filter *.txt -ErrorAction SilentlyContinue -ErrorVariable e4
$r.filter = "$e4"
$env:AI_CALENDAR_TEST = '1'
Remove-Item Env:AI_CALENDAR_TEST
$r.env = [bool]$env:AI_CALENDAR_TEST
Remove-Item 課/d -Recurse -WhatIf
$r.stillThere = Test-Path 課/d
Remove-Item 課/d -Recurse
$r.moved = @(Get-ChildItem -Recurse -File 垃圾桶 | ForEach-Object { $_.FullName.Substring($PWD.Path.Length + 1) })
Remove-Item 垃圾桶 -Recurse
$r.emptied = Test-Path 垃圾桶
Remove-Item $env:OUTSIDE -Recurse -ErrorAction SilentlyContinue -ErrorVariable e5
$r.outside = @((Test-Path $env:OUTSIDE), "$e5")
Set-Content u.txt '中文'
Write-Progress -Activity 'x' -Status 'y'
Get-Item u.txt | Format-Table
$r | ConvertTo-Json -Compress`;
    const { stdout, stderr } = await run(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, AI_CALENDAR_ROOT: dir, OUTSIDE: outside },
      },
    );
    const lines = stdout.trim().split(/\r?\n/);
    const r = JSON.parse(lines.at(-1)!) as Record<string, unknown>;
    expect(r.readOnly).toEqual([true, expect.stringContaining("read-only")]);
    expect(r.children).toEqual([true, expect.stringContaining("children")]);
    expect(r.missing).toBe(true);
    expect(r.filter).toContain("pipe Get-ChildItem");
    expect(r.env).toBe(false);
    expect(stdout).toContain("Move to 垃圾桶");
    expect(stderr).not.toContain("CLIXML");
    // A table is as wide as what is in it.
    expect(
      Math.max(...lines.slice(0, -1).map((line) => line.length)),
    ).toBeLessThan(300);
    expect(r.stillThere).toBe(true);
    expect(r.moved).toEqual([
      expect.stringMatching(/^垃圾桶\\\d{4}-\d{2}-\d{2} \d{6}\\課\\d\\a\.txt$/),
    ]);
    expect(r.emptied).toBe(false);
    expect(r.outside).toEqual([true, expect.stringContaining("工作資料夾")]);
    const bytes = await readFile(path.join(dir, "u.txt"));
    expect(
      bytes
        .toString("utf8")
        .replace(/^\uFEFF/, "")
        .trim(),
    ).toBe("中文");
  }, 60_000);
});

describe("the tool in a Pi session", () => {
  it("times out and runs with the prelude in the 工作資料夾", async () => {
    const pi = await loadPi();
    const root = await mkdtemp(path.join(os.tmpdir(), "root-"));
    const tool = powershellTool(pi, root);
    const results = await runTools(
      [tool],
      [
        fauxToolCall("powershell", {
          command: "Start-Sleep -Seconds 5",
          timeout: 1,
        }),
        fauxToolCall("powershell", {
          command:
            "New-Item -ItemType File a.txt | Out-Null; Remove-Item a.txt; (Get-ChildItem -Recurse -File 垃圾桶).Name",
        }),
        fauxToolCall("powershell", {
          command:
            "Set-Content long.txt ('hello ' + 'A' * 5000); Select-String -Path long.txt -Pattern hello",
        }),
      ],
    );
    const [timedOut, removed, found] = results;
    expect(found?.text).toContain("這行共");
    expect(found?.text.length).toBeLessThan(MAX_LINE + 200);
    expect(timedOut?.isError).toBe(true);
    expect(timedOut?.text).toContain("timed out after 1 seconds");
    expect(removed?.isError).toBe(false);
    expect(removed?.text).toContain("a.txt");
    expect(existsSync(path.join(root, "a.txt"))).toBe(false);
  }, 60_000);
});
