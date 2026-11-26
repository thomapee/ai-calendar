import path from "node:path";
import { defaultData } from "../store/defaults";
import { DEFAULT_SYSTEM_PROMPT, materialDirs, systemPrompt } from "./prompt";

describe("systemPrompt", () => {
  const ai = defaultData().settings.ai;

  it("uses the default when the student has none", () => {
    expect(systemPrompt({ ...ai, systemPrompt: null })).toBe(
      DEFAULT_SYSTEM_PROMPT,
    );
  });

  it("uses the student's own prompt", () => {
    expect(systemPrompt({ ...ai, systemPrompt: "只用英文" })).toBe("只用英文");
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
