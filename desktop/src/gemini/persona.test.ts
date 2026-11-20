// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const persona = readFileSync(
  path.join(__dirname, "..", "..", "resources", "agent", "persona.md"),
  "utf8",
);

const PLANNER_TOOLS = [
  "get_today",
  "get_week",
  "list_inbox",
  "get_item",
  "find_free_slots",
  "create_item_draft",
  "split_item_draft",
  "complete_step",
  "propose_changes",
];

describe("persona.md", () => {
  it("uses glossary terms", () => {
    for (const banned of ["待辦", "讀書時段", "隨時問", "mcp__planner__"]) {
      expect(persona, banned).not.toContain(banned);
    }
    // 行事曆 only inside 外部行事曆.
    expect(persona.replaceAll("外部行事曆", "")).not.toContain("行事曆");
    for (const term of [
      "日曆",
      "事項",
      "時段",
      "可安排時間",
      "待安排",
      "草稿",
      "日曆變更",
      "工作區",
    ]) {
      expect(persona, term).toContain(term);
    }
  });

  it("names mcp_planner_propose_changes and the other eight planner tools", () => {
    for (const tool of PLANNER_TOOLS) {
      expect(persona, tool).toContain(`mcp_planner_${tool}`);
    }
  });

  it("lists the available tools and has no model placeholder", () => {
    expect(persona).toContain("${AvailableTools}");
    expect(persona).not.toContain("{{model}}");
  });

  it("says commands run in Windows PowerShell, never use $(…), and need a one-sentence zh-Hant description", () => {
    expect(persona).toContain("Windows PowerShell");
    expect(persona).toContain("$(");
    expect(persona).toMatch(/description[^\n]*一句[^\n]*繁體中文/);
  });

  it("forbids installing software", () => {
    expect(persona).toMatch(/不要[^\n]*安裝/);
    expect(persona).toContain("pip install");
  });

  it("keeps the six calendar rules", () => {
    for (const n of ["1.", "2.", "3.", "4.", "5.", "6."]) {
      expect(persona).toMatch(new RegExp(`^${n.replace(".", "\\.")} `, "m"));
    }
  });
});
