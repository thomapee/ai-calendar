import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkInternals,
  parseInternals,
  rowBlock,
} from "./dsh-internals-check.mjs";

const MD = `
| Package | File | Literal | Line | Used for |
| ------- | ---- | ------- | ---- | -------- |
| \`@deepseek-ai/dsh-llm\` | \`lib/index.d.ts\` | \`'llm/stream'\` | 45 | replies |

| Kind     | Row id        | After overlay      |
| -------- | ------------- | ------------------ |
| dump-row | \`otel\`        | disabled (unused)  |
| dump-row | \`web\`         | patched: providers |

| Kind          | Plugin id        | Change  |
| ------------- | ---------------- | ------- |
| preset-plugin | \`persona\`        | kept    |
| preset-plugin | \`tool-schedule\`  | removed |
`;

const BASE = `# == @deepseek-ai/dsh-base
- id: otel
  name: '@deepseek-ai/dsh-otel'
- id: web
  name: '@deepseek-ai/dsh-web'
- id: preset-standard
  config:
    plugins:
      - id: persona
      - id: tool-schedule
`;

const OVERLAY = `# == @deepseek-ai/dsh-base, patched
- id: otel
  name: '@deepseek-ai/dsh-otel'
  disabled: true
- id: web
  config:
    searchProvider: deepseek-search-api
- id: preset-standard
  config:
    plugins:
      - id: persona
`;

const files = { "@deepseek-ai/dsh-llm/lib/index.d.ts": "x 'llm/stream' y" };
const readFile = (pkg, file) => files[`${pkg}/${file}`] ?? null;

describe("parseInternals", () => {
  it("reads the three kinds of rows", () => {
    expect(parseInternals(MD)).toEqual({
      literals: [
        {
          pkg: "@deepseek-ai/dsh-llm",
          file: "lib/index.d.ts",
          literal: "'llm/stream'",
        },
      ],
      rows: [
        { id: "otel", disabled: true },
        { id: "web", disabled: false },
      ],
      presetPlugins: [
        { id: "persona", removed: false },
        { id: "tool-schedule", removed: true },
      ],
    });
  });

  it("finds every row of the committed INTERNALS.md", () => {
    const md = fs.readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
        "resources",
        "dsh",
        "INTERNALS.md",
      ),
      "utf8",
    );
    const parsed = parseInternals(md);
    expect(parsed.literals).toHaveLength(39);
    expect(parsed.rows).toHaveLength(34);
    expect(parsed.presetPlugins).toHaveLength(7);
  });
});

describe("rowBlock", () => {
  it("stops at the next row or group comment", () => {
    expect(rowBlock(OVERLAY, "otel")).toEqual([
      "- id: otel",
      "  name: '@deepseek-ai/dsh-otel'",
      "  disabled: true",
    ]);
    expect(rowBlock(OVERLAY, "missing")).toBeNull();
  });
});

describe("checkInternals", () => {
  const internals = parseInternals(MD);

  it("passes when every row holds", () => {
    expect(
      checkInternals(internals, {
        readFile,
        baseDump: BASE,
        overlayDump: OVERLAY,
      }),
    ).toEqual([]);
  });

  it("reports a vanished literal, a row the overlay stopped disabling and a kept removal", () => {
    const failures = checkInternals(internals, {
      readFile: () => "nothing here",
      baseDump: BASE,
      overlayDump: OVERLAY.replace("  disabled: true\n", "").replace(
        "      - id: persona\n",
        "      - id: persona\n      - id: tool-schedule\n",
      ),
    });
    expect(failures).toEqual([
      "file-literal: @deepseek-ai/dsh-llm/lib/index.d.ts no longer has 'llm/stream'",
      "dump-row: the overlay no longer disables otel",
      "preset-plugin: the overlay no longer removes tool-schedule",
    ]);
  });

  it("reports a missing file, row and preset plugin", () => {
    const failures = checkInternals(internals, {
      readFile: () => null,
      baseDump: BASE.replace("- id: web\n", "").replace(
        "      - id: persona\n",
        "",
      ),
      overlayDump: OVERLAY,
    });
    expect(failures).toEqual([
      "file-literal: @deepseek-ai/dsh-llm/lib/index.d.ts is missing",
      "dump-row: web is not in dsh's --dump-config",
      "preset-plugin: preset-standard has no persona",
    ]);
  });

  it("fails when the file parses to no rows", () => {
    expect(
      checkInternals(parseInternals("# nothing"), {
        readFile,
        baseDump: BASE,
        overlayDump: OVERLAY,
      }),
    ).toHaveLength(1);
  });
});
