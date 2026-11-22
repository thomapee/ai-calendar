import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { insideMaterials, materialsGuard } from "./guard";
import { loadPi, piEnvironment } from "./pi";
import { fakeModel } from "./test-faux";

describe("insideMaterials", () => {
  let root: string;
  let dirs: string[];
  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "guard-"));
    await mkdir(path.join(root, "微積分", "教材"), { recursive: true });
    await mkdir(path.join(root, "微積分", "作業", "報告", "產出"), {
      recursive: true,
    });
    dirs = [
      path.join(root, "微積分", "教材"),
      path.join("D:\\別處", "統計", "教材"),
    ];
  });

  it.each([
    "微積分\\教材\\a.md",
    "./微積分/教材/a.md",
    "作業\\..\\微積分\\教材\\a.md",
    "微積分\\教材",
    "微積分\\教材\\新資料夾\\b.md",
    "@微積分/教材/a.md",
  ])("blocks %s", (target) => {
    expect(insideMaterials(target, root, dirs)).toBe(true);
  });

  it("blocks absolute paths in any letter case and relinked courses", () => {
    const abs = path.join(root, "微積分", "教材", "a.md");
    expect(insideMaterials(abs, root, dirs)).toBe(true);
    expect(insideMaterials(abs.toUpperCase(), root, dirs)).toBe(true);
    expect(insideMaterials("D:\\別處\\統計\\教材\\x.pdf", root, dirs)).toBe(
      true,
    );
  });

  it.each([
    "微積分\\教材x\\a.md",
    "微積分\\作業\\報告\\產出\\a.md",
    "微積分\\教材.md",
    "C:\\別的地方\\a.md",
  ])("allows %s", (target) => {
    expect(insideMaterials(target, root, dirs)).toBe(false);
  });
});

describe("materialsGuard in a Pi session", () => {
  it("blocks a write into 教材 and allows one into 產出", async () => {
    piEnvironment();
    const root = await mkdtemp(path.join(os.tmpdir(), "guard-run-"));
    const materials = path.join(root, "微積分", "教材");
    await mkdir(materials, { recursive: true });
    const agentDir = path.join(root, ".pi");
    const pi = await loadPi();
    const fake = await fakeModel(agentDir);
    fake.respond([
      fauxAssistantMessage(
        [
          fauxToolCall("write", {
            path: "微積分/教材/改.md",
            content: "x",
          }),
          fauxToolCall("write", {
            path: "微積分/作業/報告/產出/答.md",
            content: "y",
          }),
        ],
        { stopReason: "toolUse" },
      ),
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
      extensionFactories: [
        materialsGuard(
          () => root,
          () => [materials],
        ),
      ],
    });
    await resourceLoader.reload();
    const { session } = await pi.createAgentSession({
      cwd: root,
      agentDir,
      model: fake.model,
      modelRuntime: fake.runtime,
      tools: ["write"],
      sessionManager: pi.SessionManager.inMemory(root),
      settingsManager,
      resourceLoader,
    });
    await session.prompt("寫檔");
    const results = session.messages.filter((m) => m.role === "toolResult");
    session.dispose();

    expect(existsSync(path.join(materials, "改.md"))).toBe(false);
    expect(
      existsSync(path.join(root, "微積分", "作業", "報告", "產出", "答.md")),
    ).toBe(true);
    expect(JSON.stringify(results[0])).toContain("教材不能修改");
  });
});
