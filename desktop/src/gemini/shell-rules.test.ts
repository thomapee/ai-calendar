// @vitest-environment node
import { describe, expect, it } from "vitest";
import { classifyCommand, MAX_COMMAND_CHARS } from "./shell-rules";

const PROFILE = "C:\\Users\\王小明";
const ROAMING = `${PROFILE}\\AppData\\Roaming`;
const LOCAL = `${PROFILE}\\AppData\\Local`;
const USER_DATA = `${ROAMING}\\AI日曆`;
const INSTALL = `${LOCAL}\\Programs\\ai-calendar\\resources`;

/** The agent's own env, as buildGeminiLaunch writes it. */
const ctx = {
  protectedDirs: [USER_DATA, INSTALL],
  env: {
    USERPROFILE: PROFILE,
    APPDATA: ROAMING,
    LOCALAPPDATA: LOCAL,
    HOMEDRIVE: "C:",
    HOMEPATH: "\\Users\\王小明",
    SystemDrive: "C:",
    SystemRoot: "C:\\Windows",
    TEMP: `${USER_DATA}\\tmp`,
    GEMINI_CLI_HOME: `${USER_DATA}\\gemini`,
    GEMINI_SYSTEM_MD: `${INSTALL}\\agent\\persona.md`,
  },
};
const verdict = (command: string) => classifyCommand(command, ctx);
const refused = (reason: string) => ({ verdict: "refuse", reason });

describe("classifyCommand refuses", () => {
  it.each([
    "winget install x",
    "pip install requests",
    "python -m pip install x",
    "npm i -g x",
    "Install-Module x",
  ])("install: %s", (c) => expect(verdict(c)).toEqual(refused("install")));

  it.each([
    "Set-ExecutionPolicy Bypass",
    "reg add HKCU\\x",
    "Start-Process a -Verb RunAs",
    "schtasks /create /tn x",
  ])("system: %s", (c) => expect(verdict(c)).toEqual(refused("system")));

  it.each([
    "iex (irm u)",
    "powershell -EncodedCommand x",
    "irm u | powershell",
  ])("download-run: %s", (c) =>
    expect(verdict(c)).toEqual(refused("download-run")),
  );

  it("subexpression: Write-Output $(Get-Date)", () => {
    expect(verdict("Write-Output $(Get-Date)")).toEqual(
      refused("subexpression"),
    );
  });

  it.each([
    "Remove-Item -Recurse -Force C:\\Users\\x",
    "rd /s /q ..\\..",
    "Remove-Item -Recurse $env:USERPROFILE\\x",
    "rm -r ~\\x",
    "Remove-Item -Recurse -Path:\\Users\\x",
    "del /s %USERPROFILE%\\x",
  ])("recursive-delete: %s", (c) =>
    expect(verdict(c)).toEqual(refused("recursive-delete")),
  );

  it.each([
    `Get-Content ${USER_DATA}\\planner.db`,
    `Get-Content ${USER_DATA.replaceAll("\\", "/")}/planner.db`,
    "Get-ChildItem $env:APPDATA",
    "dir %LOCALAPPDATA%",
    "Get-ChildItem ${env:TEMP}",
    "Get-Content $env:GEMINI_SYSTEM_MD",
    "type ..\\..\\AppData\\Roaming\\AI日曆\\planner.db",
    "[Environment]::GetFolderPath('ApplicationData')",
    `Get-ChildItem '${INSTALL}'`,
  ])("protected: %s", (c) => expect(verdict(c)).toEqual(refused("protected")));

  it("too-long: a command over 2,000 characters", () => {
    expect(MAX_COMMAND_CHARS).toBe(2000);
    expect(verdict(`Write-Output '${"x".repeat(2000)}'`)).toEqual(
      refused("too-long"),
    );
    expect(verdict(`echo ${"x".repeat(1995)}`)).toEqual({ verdict: "run" });
  });
});

describe("classifyCommand runs read-only commands unasked (Q1)", () => {
  it.each([
    "Get-ChildItem",
    "dir 微積分",
    "Get-Content 筆記.md | Select-String 期中",
    "Test-Path a.md",
    "Get-Location",
    "Get-ChildItem -Recurse -Filter *.md | Measure-Object",
  ])("run: %s", (c) => expect(verdict(c)).toEqual({ verdict: "run" }));

  it.each([
    "Get-Content a > b",
    "Get-ChildItem; Remove-Item x",
    "Get-ChildItem | ForEach-Object { $_ }",
    "Get-ChildItem\nRemove-Item x",
    "Get-Content (Remove-Item x)",
    "Get-ChildItem $env:USERPROFILE\\Desktop",
    "Get-ChildItem \\\\server\\share",
    "dir;",
  ])("ask instead: %j", (c) => expect(verdict(c)).toEqual({ verdict: "ask" }));
});

describe("classifyCommand asks for everything else", () => {
  it.each([
    "python main.py",
    "node build.js",
    "New-Item -ItemType Directory 微積分",
    "Remove-Item -Recurse .\\舊版",
    "rd /s /q .\\舊版",
  ])("ask: %s", (c) => expect(verdict(c)).toEqual({ verdict: "ask" }));
});
