import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { guardedFileTools, insideAny, isNetworkPath } from "./guard";
import { loadPi, piEnvironment } from "./pi";
import { fakeModel } from "./test-faux";

describe("insideAny", () => {
  let root: string;
  let dirs: string[];
  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "guard-"));
    await mkdir(path.join(root, "微積分", "教材"), { recursive: true });
    dirs = [
      path.join(root, "微積分", "教材"),
      path.join("D:\\別處", "統計", "教材"),
    ];
  });

  it("blocks the folder, files and new folders inside it, in any case", () => {
    const m = path.join(root, "微積分", "教材");
    expect(insideAny(m, dirs)).toBe(true);
    expect(insideAny(path.join(m, "a.md"), dirs)).toBe(true);
    expect(insideAny(path.join(m, "新", "b.md"), dirs)).toBe(true);
    expect(insideAny(path.join(m, "a.md").toUpperCase(), dirs)).toBe(true);
    expect(insideAny("D:\\別處\\統計\\教材\\x.pdf", dirs)).toBe(true);
  });

  it("allows look-alike names and other folders", () => {
    const course = path.join(root, "微積分");
    expect(insideAny(path.join(course, "教材x", "a"), dirs)).toBe(false);
    expect(insideAny(path.join(course, "教材.md"), dirs)).toBe(false);
    expect(
      insideAny(path.join(course, "作業", "報告", "產出", "a"), dirs),
    ).toBe(false);
  });
});

describe("guarded file tools in a Pi session", () => {
  type Calls = (root: string) => ReturnType<typeof fauxToolCall>[];
  /** Runs one scripted turn of tool calls, built from the temp root. */
  async function run(calls: Calls) {
    const root = await mkdtemp(path.join(os.tmpdir(), "guard-run-"));
    piEnvironment(path.join(root, ".pi"));
    const materials = path.join(root, "微積分", "教材");
    await mkdir(materials, { recursive: true });
    await writeFile(path.join(materials, "講義.md"), "原文", "utf8");
    const app = path.join(root, "app");
    const attachments = path.join(app, "conversations", "attachments");
    await mkdir(attachments, { recursive: true });
    await writeFile(path.join(app, "keys.json"), "祕密", "utf8");
    await writeFile(path.join(attachments, "截圖.txt"), "貼上的", "utf8");
    // Beside the 工作資料夾: a folder outside it, and the bundled skills, which may be read.
    await mkdir(`${root}-外`);
    await writeFile(path.join(`${root}-外`, "secret.txt"), "外面的", "utf8");
    await mkdir(`${root}-skills`);
    await writeFile(path.join(`${root}-skills`, "SKILL.md"), "技能", "utf8");
    const agentDir = path.join(root, ".pi");
    const pi = await loadPi();
    const fake = await fakeModel(agentDir);
    fake.respond([
      fauxAssistantMessage(calls(root), { stopReason: "toolUse" }),
      fauxAssistantMessage("完成"),
    ]);
    const settingsManager = pi.SettingsManager.inMemory({});
    const resourceLoader = new pi.DefaultResourceLoader({
      cwd: root,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    });
    await resourceLoader.reload();
    const { session } = await pi.createAgentSession({
      cwd: root,
      agentDir,
      model: fake.model,
      modelRuntime: fake.runtime,
      tools: ["read", "ls", "write", "edit"],
      customTools: guardedFileTools(pi, root, {
        reach: {
          read: [root, `${root}-skills`],
          write: [root],
          privateArea: { dir: app, except: [attachments] },
        },
        materialDirs: () => [materials],
      }),
      sessionManager: pi.SessionManager.inMemory(root),
      settingsManager,
      resourceLoader,
    });
    await session.prompt("寫檔");
    const results = session.messages.filter((m) => m.role === "toolResult");
    session.dispose();
    return { root, materials, app, results };
  }

  it("never reads, lists or writes the app's own folder, but pasted attachments", async () => {
    const { app, results } = await run((r) => [
      fauxToolCall("read", { path: path.join(r, "app", "keys.json") }),
      fauxToolCall("read", { path: "APP/Keys.json" }),
      fauxToolCall("ls", { path: "app" }),
      fauxToolCall("write", { path: "app/data.json", content: "{}" }),
      fauxToolCall("read", {
        path: "app/conversations/attachments/截圖.txt",
      }),
    ]);
    const texts = results.map((r) => JSON.stringify(r.content));
    expect(texts.slice(0, 4)).toEqual(
      Array(4).fill(expect.stringContaining("AI日曆 自己的資料")),
    );
    expect(texts[4]).toContain("貼上的");
    expect(existsSync(path.join(app, "data.json"))).toBe(false);
  });

  it("reads the skills but nothing else outside the 工作資料夾, and writes only inside it", async () => {
    const { root, results } = await run((r) => [
      fauxToolCall("read", { path: path.join(`${r}-外`, "secret.txt") }),
      fauxToolCall("ls", { path: `${r}-外` }),
      fauxToolCall("write", { path: `${r}-外/new.txt`, content: "x" }),
      fauxToolCall("write", { path: `${r}-skills/x.md`, content: "x" }),
      fauxToolCall("read", { path: path.join(`${r}-skills`, "SKILL.md") }),
    ]);
    const texts = results.map((r) => JSON.stringify(r.content));
    expect(texts.slice(0, 4)).toEqual(
      Array(4).fill(expect.stringContaining("只能讀寫工作資料夾")),
    );
    expect(texts[4]).toContain("技能");
    expect(existsSync(path.join(`${root}-外`, "new.txt"))).toBe(false);
  });

  it("blocks every spelling of a 教材 path and allows 產出", async () => {
    const { root, materials, results } = await run((r) => {
      const slash = r.replace(/\\/g, "/");
      return [
        fauxToolCall("write", { path: "微積分/教材/a.md", content: "x" }),
        fauxToolCall("write", {
          path: `/${slash[0]!.toLowerCase()}${slash.slice(2)}/微積分/教材/b.md`,
          content: "x",
        }),
        fauxToolCall("write", {
          path: encodeURI(`file:///${slash}/微積分/教材/c.md`),
          content: "x",
        }),
        fauxToolCall("edit", {
          path: "微積分/教材/講義.md",
          edits: [{ oldText: "原文", newText: "改過" }],
        }),
        fauxToolCall("write", {
          path: "微積分/作業/報告/產出/答.md",
          content: "y",
        }),
      ];
    });
    for (const name of ["a.md", "b.md", "c.md"])
      expect(existsSync(path.join(materials, name))).toBe(false);
    expect(results.slice(0, 4).map((r) => JSON.stringify(r))).toEqual(
      Array(4).fill(expect.stringContaining("教材不能修改")),
    );
    expect(
      existsSync(path.join(root, "微積分", "作業", "報告", "產出", "答.md")),
    ).toBe(true);
  });
});

test("a network or device path is never inside the 工作資料夾, and is told apart without touching it", () => {
  for (const p of [
    String.raw`\\attacker.example\s\x.pdf`,
    "//attacker.example/s/x.pdf",
    String.raw`\\?\UNC\attacker.example\s\x`,
    String.raw`\\.\pipe\x`,
    "file://attacker.example/s/a.png",
  ]) {
    expect(isNetworkPath(p)).toBe(true);
    expect(insideAny(p, [os.tmpdir()])).toBe(false);
  }
  expect(isNetworkPath(String.raw`C:\work\a.pdf`)).toBe(false);
  expect(isNetworkPath("file:///C:/work/a.png")).toBe(false);
});
