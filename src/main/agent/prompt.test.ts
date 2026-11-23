import path from "node:path";
import { defaultData } from "../store/defaults";
import { DEFAULT_SYSTEM_PROMPT, materialDirs, systemPrompt } from "./prompt";

describe("systemPrompt", () => {
  const ai = defaultData().settings.ai;

  it("uses the default and adds the 工作資料夾", () => {
    const text = systemPrompt({ ...ai, systemPrompt: null }, "D:\\AI日曆");
    expect(text.startsWith(DEFAULT_SYSTEM_PROMPT)).toBe(true);
    expect(text).toContain("工作資料夾：D:\\AI日曆");
  });

  it("tells the model about the app tools and the context block", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("read_calendar");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("<context>");
  });

  it("sends searches to PowerShell", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("Select-String");
  });

  it("uses the student's own prompt", () => {
    const text = systemPrompt({ ...ai, systemPrompt: "只用英文" }, "D:\\x");
    expect(text).toBe("只用英文\n\n工作資料夾：D:\\x");
  });
});

describe("materialDirs", () => {
  it("lists each course's 教材, relinked ones included", () => {
    const data = defaultData();
    data.courses = [
      { id: "a", name: "微積分", color: "#000000", folder: "微積分" },
      { id: "b", name: "統計", color: "#000000", folder: "D:\\別處\\統計" },
    ];
    expect(materialDirs(data, "C:\\R")).toEqual([
      path.join("C:\\R", "微積分", "教材"),
      path.join("D:\\別處\\統計", "教材"),
    ]);
  });
});
