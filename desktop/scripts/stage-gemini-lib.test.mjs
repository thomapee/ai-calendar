// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkStagedGemini } from "./stage-gemini-lib.mjs";

const tmp = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A staged folder: package.json with name and version, and optionally bundle/gemini.js. */
function stage({
  name = "@google/gemini-cli",
  version = "0.68.0",
  bundle = true,
} = {}) {
  const d = mkdtempSync(path.join(os.tmpdir(), "stage-gemini-"));
  tmp.push(d);
  writeFileSync(
    path.join(d, "package.json"),
    JSON.stringify({ name, version }),
  );
  if (bundle) {
    mkdirSync(path.join(d, "bundle"));
    writeFileSync(path.join(d, "bundle", "gemini.js"), "// cli\n");
  }
  return d;
}

describe("checkStagedGemini", () => {
  it("accepts @google/gemini-cli 0.68.0 with bundle/gemini.js", () => {
    expect(checkStagedGemini(stage())).toBeNull();
  });

  it("refuses another version", () => {
    expect(checkStagedGemini(stage({ version: "0.69.0" }))).toContain("0.68.0");
  });

  it("refuses another package", () => {
    expect(checkStagedGemini(stage({ name: "gemini-cli" }))).not.toBeNull();
  });

  it("refuses a stage without bundle/gemini.js", () => {
    expect(checkStagedGemini(stage({ bundle: false }))).toContain("gemini.js");
  });

  it("refuses a stage that carries node_modules", () => {
    const d = stage();
    mkdirSync(path.join(d, "node_modules"));
    expect(checkStagedGemini(d)).toContain("node_modules");
  });

  it("refuses a missing folder", () => {
    expect(
      checkStagedGemini(path.join(os.tmpdir(), "no-such-stage-x")),
    ).not.toBeNull();
  });
});
