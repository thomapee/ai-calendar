import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { modelSchema, thinkingSchema } from "../../shared/schema";
import { AI_PROVIDER } from "./agent";
import { loadPi, piEnvironment, piRuntime } from "./pi";
import { fakeModel } from "./test-faux";

describe("pi", () => {
  let home: string;
  const saved = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
  };

  beforeAll(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "pi-home-"));
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    piEnvironment(path.join(home, "pi"));
  });
  afterAll(() => {
    process.env.HOME = saved.HOME;
    process.env.USERPROFILE = saved.USERPROFILE;
  });

  it("points Pi at the given folder instead of ~/.pi", () => {
    const dir = path.join(home, "elsewhere");
    piEnvironment(dir);
    expect(process.env.PI_CODING_AGENT_DIR).toBe(dir);
    piEnvironment(path.join(home, "pi"));
  });

  it("answers from a scripted model without touching the home folder", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "pi-"));
    const agentDir = path.join(dir, "pi");
    const pi = await loadPi();
    const fake = await fakeModel(agentDir);
    fake.respond([fauxAssistantMessage("好")]);
    const settingsManager = pi.SettingsManager.inMemory({});
    const resourceLoader = new pi.DefaultResourceLoader({
      cwd: dir,
      agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: "測試",
    });
    await resourceLoader.reload();
    const { session } = await pi.createAgentSession({
      cwd: dir,
      agentDir,
      model: fake.model,
      modelRuntime: fake.runtime,
      tools: ["read"],
      sessionManager: pi.SessionManager.inMemory(dir),
      settingsManager,
      resourceLoader,
    });
    await session.prompt("你好");
    const last = session.messages.at(-1);
    session.dispose();

    expect(last?.role).toBe("assistant");
    expect(JSON.stringify(last)).toContain("好");
    expect(existsSync(path.join(home, ".pi"))).toBe(false);
  });

  it.each(modelSchema.options.filter((id) => id !== "antigravity"))(
    "knows %s, and Google takes each 思考程度 offered for it",
    async (id) => {
      const [{ clampThinkingLevel }, { resolveGoogleThinkingLevel }] =
        await Promise.all([
          import("@earendil-works/pi-ai/models"),
          import("@earendil-works/pi-ai/api/google-shared"),
        ]);
      const dir = await mkdtemp(path.join(os.tmpdir(), "pi-models-"));
      const model = (await piRuntime(dir)).getModel(AI_PROVIDER, id);
      expect(model).toBeDefined();
      for (const level of thinkingSchema.options) {
        expect(clampThinkingLevel(model!, level)).toBe(level);
        expect(resolveGoogleThinkingLevel(model as never, level)).toBe(level);
      }
    },
  );
});
