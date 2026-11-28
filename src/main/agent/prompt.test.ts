import path from "node:path";
import { defaultData } from "../store/defaults";
import { DEFAULT_SYSTEM_PROMPT, materialDirs, systemPrompt } from "./prompt";

describe("systemPrompt", () => {
  const ai = defaultData().settings.ai;

  it("uses the default and adds that the tools reach only the 工作資料夾", () => {
    const text = systemPrompt({ ...ai, systemPrompt: null }, "D:\\x", {
      python: false,
      windowsPowerShell: false,
      tronClass: false,
    });
    expect(text).toBe(
      `${DEFAULT_SYSTEM_PROMPT}\n\n只能讀寫工作資料夾裡的檔案；學生附加的檔案可以讀。\n\n工作資料夾：D:\\x`,
    );
  });

  it("uses the student's own prompt and adds what the system knows", () => {
    const text = systemPrompt({ ...ai, systemPrompt: "只用英文" }, "D:\\x", {
      python: true,
      windowsPowerShell: true,
      tronClass: true,
    });
    expect(text.startsWith("只用英文\n\n")).toBe(true);
    expect(text).toContain("Python 3.15");
    expect(text).toContain("Windows PowerShell 5.1");
    expect(text).toContain("TronClass");
    expect(text.endsWith("工作資料夾：D:\\x")).toBe(true);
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
