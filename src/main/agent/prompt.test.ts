import path from "node:path";
import { defaultData } from "../store/defaults";
import { DEFAULT_SYSTEM_PROMPT, materialDirs, systemPrompt } from "./prompt";

describe("systemPrompt", () => {
  const ai = defaultData().settings.ai;

  it("puts the default first, then the app's rules", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      { python: false, windowsPowerShell: false },
    );
    expect(text.startsWith(`${DEFAULT_SYSTEM_PROMPT}\n\n- 工作資料夾`)).toBe(
      true,
    );
    expect(text).not.toContain("Python");
    expect(text).not.toContain("PowerShell 是 5.1");
  });

  it("keeps the app's rules after the student's own part, with what the system knows", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: "只用英文" },
      { python: true, windowsPowerShell: true },
    );
    expect(text.startsWith("只用英文\n\n- 工作資料夾")).toBe(true);
    expect(text).toContain("<context>");
    expect(text).toContain("Python 3.15");
    expect(text).toContain("PowerShell 是 5.1");
    expect(text).toContain("final: true");
    expect(text).toContain("讀檔一律用 read");
  });

  it("leaves out for Antigravity what only the app's own tools need", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      { python: true, windowsPowerShell: true, agy: true },
    );
    expect(text).toContain("- 工作資料夾");
    expect(text).toContain("PDF、Office、HTML 檔和學生附加的檔案用 read 讀");
    expect(text).toContain("直接做，不用先問。");
    expect(text).toContain("<context>");
    expect(text).toContain("Python 3.15");
    expect(text).not.toContain("final");
    expect(text).not.toContain("讀檔一律");
    expect(text).not.toContain("PowerShell 是 5.1");
  });
});

describe("materialDirs", () => {
  it("lists each course's 教材, relinked ones included", () => {
    const data = defaultData();
    data.courses = [
      { id: "a", name: "微積分", folder: "微積分" },
      { id: "b", name: "統計", folder: "D:\\別處\\統計" },
    ];
    expect(materialDirs(data, "C:\\R")).toEqual([
      path.join("C:\\R", "微積分", "教材"),
      path.join("D:\\別處\\統計", "教材"),
    ]);
  });
});
