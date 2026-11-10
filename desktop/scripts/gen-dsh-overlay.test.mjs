import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DISABLED_PRIVACY_ROWS,
  UNUSED_ROWS,
  HIDDEN_UI_ROWS,
  buildOverlay,
  extractPresetStandard,
} from "./gen-dsh-overlay.mjs";

const RESOURCES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "resources",
  "dsh",
);
const read = (name) => fs.readFileSync(path.join(RESOURCES, name), "utf8");
const persona = read("persona.md");

// js-yaml is eslint's own dependency; resolving it through eslint avoids a new root dependency.
// js-yaml is not a root dependency. It resolves through pnpm's private hoist
// (node_modules/.pnpm/node_modules/js-yaml), reachable from inside the store, so the lookup is
// anchored at eslint's real path. The owner decides on a devDependency at the end of the plan.
function loadJsYaml() {
  try {
    const fromEslint = createRequire(
      createRequire(import.meta.url).resolve("eslint"),
    );
    const mod = fromEslint("js-yaml");
    if (typeof mod?.DEFAULT_SCHEMA?.extend !== "function")
      throw new Error("no DEFAULT_SCHEMA.extend");
    return mod;
  } catch (error) {
    throw new Error(
      `gen-dsh-overlay.test needs js-yaml 4 (DEFAULT_SCHEMA.extend) resolvable from the repo root: ${error.message}. Run pnpm install or add js-yaml as a devDependency.`,
    );
  }
}
const jsYaml = loadJsYaml();
// dsh config uses `!!js <expression>` scalars; keep the expression as a string.
const jsTag = new jsYaml.Type("tag:yaml.org,2002:js", {
  kind: "scalar",
  construct: (data) => ({ js: data }),
});
const parse = (text) =>
  jsYaml.load(text, { schema: jsYaml.DEFAULT_SCHEMA.extend([jsTag]) });

const DUMP = `# == @deepseek-ai/dsh-base
- id: tool-subagent
  name: '@deepseek-ai/dsh-tool-subagent'
- id: preset-standard
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: standard
    order: 1
    plugins:
      - id: persona
        name: '@deepseek-ai/dsh-persona'
        config:
          prefix: You are a coding agent powered by the {{model}} model.
      - id: agent-instructions
        name: '@deepseek-ai/dsh-agent-instructions'
        config:
          maxBytes: 65536
      - id: time-context
        name: '@deepseek-ai/dsh-time-context'
      - id: tool-schedule
        name: '@deepseek-ai/dsh-tool-schedule'
      - id: delegation
        name: cordis:group
        group: true
        config:
          - id: tool-subagent
            name: '@deepseek-ai/dsh-tool-subagent'
          - id: tool-workflow
            name: '@deepseek-ai/dsh-tool-workflow'
      - id: tool-todo
        name: '@deepseek-ai/dsh-tool-todo'
      - id: tool-plugin-manager
        name: '@deepseek-ai/dsh-plugin-manager/tools'
        disabled: !!js '!ctx.get(''profileContext'')'
      - id: tool-plugin-market
        name: '@deepseek-ai/dsh-plugin-market/tools'
# == @deepseek-ai/dsh-base
- id: preset-ptc
  name: '@deepseek-ai/dsh-agent-preset'
`;

/** Assertions every overlay (generated here or committed) must satisfy. */
function expectPlannerOverlay(text) {
  const rows = parse(text);
  const byId = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));

  for (const id of [
    ...DISABLED_PRIVACY_ROWS,
    ...UNUSED_ROWS,
    ...HIDDEN_UI_ROWS,
  ]) {
    expect(byId.get(id), id).toMatchObject({ disabled: true });
  }
  expect(HIDDEN_UI_ROWS).toHaveLength(20);
  expect(DISABLED_PRIVACY_ROWS).toHaveLength(7);
  // otel: the exporter service only the disabled telemetry rows use (Task 7 boot lever).
  expect(UNUSED_ROWS).toEqual(["web-search-deepseek", "otel"]);

  const inserted = rows.find((r) => r.insert).insert;
  expect(inserted.map((r) => r.id)).toEqual([
    "planner-gate",
    "planner-ui",
    "mcp-planner",
  ]);
  const [gate, ui, mcp] = inserted;
  expect(ui.name).toBe("./plugins/planner-ui/index.js");
  expect(ui.config).toBeUndefined();
  expect(gate.name).toBe("./plugins/planner-gate/index.js");
  expect(Object.keys(gate.config).sort()).toEqual([
    "hostToken",
    "hostUrl",
    "protectedDirs",
    "workspaceDir",
  ]);
  expect(mcp.config).toMatchObject({
    serverName: "planner",
    transport: "streamable-http",
    failOnStartupError: true,
  });

  expect(byId.get("web").config.searchProvider).toBe("deepseek-search-api");
  expect(byId.get("web").config.fetchProvider).toBe("deepseek-fetch-api");
  expect(byId.get("web-deepseek-api").config.baseURL.js).toContain("/v1/tools");

  // Rows that must stay out: students edit them (R4, R5), or other tasks own them.
  for (const id of ["permission", "ui-settings-general"]) {
    expect(byId.has(id), id).toBe(false);
    expect(text).not.toContain(`id: ${id}`);
  }

  // Secrets: only the gate row names the host token; no row names the DeepSeek key.
  expect(text).not.toContain("DEEPSEEK_API_KEY");
  const withToken = rows.filter((r) =>
    JSON.stringify(r).includes("PLANNER_HOST_TOKEN"),
  );
  expect(withToken).toHaveLength(1);
  expect(JSON.stringify(withToken[0])).toContain("planner-gate");

  const preset = byId.get("preset-standard");
  expect(preset.name).toBeUndefined();
  const plugins = preset.config.plugins;
  const ids = plugins.map((p) => p.id);
  expect(ids).toContain("time-context");
  for (const gone of [
    "tool-schedule",
    "tool-plugin-manager",
    "tool-plugin-market",
    "delegation",
  ]) {
    expect(ids, gone).not.toContain(gone);
  }
  expect(JSON.stringify(plugins)).not.toMatch(/subagent|workflow/);
  expect(plugins.find((p) => p.id === "persona").config.prefix.trim()).toBe(
    persona.trim(),
  );
  expect(
    plugins.find((p) => p.id === "agent-instructions").config,
  ).toMatchObject({ projectRootMarkers: [".planner-workspace"] });
}

describe("gen-dsh-overlay", () => {
  it("extracts only the preset-standard row and drops its name", () => {
    const block = extractPresetStandard(DUMP);
    expect(block[0]).toBe("- id: preset-standard");
    expect(block.join("\n")).not.toContain("preset-ptc");
    expect(block.join("\n")).not.toContain("dsh-agent-preset");
  });

  it("builds an overlay that parses and meets the planner rules", () => {
    expectPlannerOverlay(buildOverlay(extractPresetStandard(DUMP), persona));
  });

  it("fails loudly when the dump lacks a plugin it edits", () => {
    const broken = DUMP.replace(
      "      - id: tool-schedule",
      "      - id: other",
    );
    expect(() => buildOverlay(extractPresetStandard(broken), persona)).toThrow(
      /tool-schedule/,
    );
  });

  it("the committed overlay meets the same rules", () => {
    expectPlannerOverlay(read("planner.patch.yml"));
  });
});

describe("home-seed.patch.yml", () => {
  const rows = parse(read("home-seed.patch.yml"));
  const permission = rows.find((r) => r.id === "permission");

  it("has exactly the two presets and workspace-write as default", () => {
    expect(Object.keys(permission.config.presets).sort()).toEqual([
      "read-only",
      "workspace-write",
    ]);
    expect(permission.config.defaultPreset).toBe("workspace-write");
    expect(read("home-seed.patch.yml")).not.toContain("danger-full-access");
  });

  it("carries the welcome-notice version", () => {
    expect(rows.find((r) => r.id === "ui-settings-general").config).toEqual({
      welcomeNoticeVersion: "2026-09-28.1",
    });
  });
});

describe("persona.md", () => {
  it("covers the required rules and never names the test requests", () => {
    for (const phrase of [
      "propose_changes",
      "get_today",
      "子資料夾",
      "pip install",
      "PDF 或 PPTX",
      ".md",
    ]) {
      expect(persona, phrase).toContain(phrase);
    }
    const requests = JSON.parse(
      fs.readFileSync(
        path.resolve(
          RESOURCES,
          "..",
          "..",
          "..",
          "eval",
          "agent",
          "requests.json",
        ),
        "utf8",
      ),
    );
    const texts = JSON.stringify(requests).match(/[^"\\]{12,}/g) ?? [];
    for (const t of texts) expect(persona).not.toContain(t);
  });
});
