import {
  fauxAssistantMessage,
  type FauxContentBlock,
} from "@earendil-works/pi-ai/providers/faux";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadPi, piEnvironment } from "../pi";
import { fakeModel } from "../test-faux";

/**
 * Runs one faux turn whose model makes `calls` with `tools` active, then says 完成; returns the
 * tool results as Pi stored them.
 */
export async function runTools(
  tools: ToolDefinition[],
  calls: FauxContentBlock[],
): Promise<{ text: string; isError: boolean }[]> {
  const root = await mkdtemp(path.join(os.tmpdir(), "tools-"));
  piEnvironment(path.join(root, "pi"));
  const pi = await loadPi();
  const agentDir = path.join(root, "pi");
  const fake = await fakeModel(agentDir);
  fake.respond([
    fauxAssistantMessage(calls, { stopReason: "toolUse" }),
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
    tools: tools.map((t) => t.name),
    customTools: tools,
    sessionManager: pi.SessionManager.inMemory(root),
    settingsManager,
    resourceLoader,
  });
  await session.prompt("做");
  const results = session.messages.flatMap((m) =>
    m.role === "toolResult"
      ? [
          {
            text: m.content
              .map((c) => (c.type === "text" ? c.text : ""))
              .join(""),
            isError: m.isError,
          },
        ]
      : [],
  );
  session.dispose();
  return results;
}
