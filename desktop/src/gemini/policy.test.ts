// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const file = path.join(
  __dirname,
  "..",
  "..",
  "resources",
  "agent",
  "policy",
  "planner.toml",
);

/** The [[rule]] tables as flat key → raw value maps (comments skipped). */
function rules(toml: string): Array<Record<string, string>> {
  return toml
    .split(/^\[\[rule\]\]\s*$/m)
    .slice(1)
    .map((block) => {
      const r: Record<string, string> = {};
      for (const line of block.split(/\r?\n/)) {
        const m = /^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(line);
        if (m) r[m[1]!] = m[2]!;
      }
      return r;
    });
}

describe("planner.toml", () => {
  it("allows mcpName planner, asks for write_file, replace, run_shell_command and web_fetch, and denies invoke_agent, activate_skill and enter_plan_mode", () => {
    const rs = rules(readFileSync(file, "utf8"));
    expect(rs).toContainEqual({
      toolName: '"*"',
      mcpName: '"planner"',
      decision: '"allow"',
      priority: "900",
    });
    for (const tool of [
      "write_file",
      "replace",
      "run_shell_command",
      "web_fetch",
    ]) {
      expect(rs).toContainEqual({
        toolName: `"${tool}"`,
        decision: '"ask_user"',
        priority: "900",
      });
    }
    for (const tool of ["invoke_agent", "activate_skill", "enter_plan_mode"]) {
      expect(rs).toContainEqual({
        toolName: `"${tool}"`,
        decision: '"deny"',
        priority: "950",
      });
    }
    expect(rs).toHaveLength(8);
  });
});
