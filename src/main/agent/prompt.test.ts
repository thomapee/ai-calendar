import path from "node:path";
import { defaultData } from "../store/defaults";
import { DEFAULT_SYSTEM_PROMPT, materialDirs, systemPrompt } from "./prompt";

const NO_KEY = "要上網搜尋，請學生到 設定 → AI 貼上 Google Gemini 的金鑰";

describe("systemPrompt", () => {
  const ai = defaultData().settings.ai;

  it("uses the default and adds the 工作資料夾", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\AI日曆",
      true,
      true,
    );
    expect(text.startsWith(DEFAULT_SYSTEM_PROMPT)).toBe(true);
    expect(text).toContain("工作資料夾：D:\\AI日曆");
  });

  it("tells the model about the app tools and the context block", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("read_calendar");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("<context>");
  });

  it("always tells the model to read pasted pages and export PDF", () => {
    for (const name of ["read_webpage", "export_pdf"])
      expect(DEFAULT_SYSTEM_PROMPT).toContain(name);
    expect(DEFAULT_SYSTEM_PROMPT).toContain("Microsoft JhengHei");
  });

  it("keeps web_search out of the base prompt", () => {
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain("web_search");
  });

  it("sends searches to PowerShell", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("Select-String");
  });

  it("uses the student's own prompt", () => {
    const own = { ...ai, systemPrompt: "只用英文" };
    const text = systemPrompt(own, "D:\\x", false, false);
    expect(text).toBe(
      `只用英文\n\n這台電腦沒有可用的 Python。\n\n${NO_KEY}\n\n工作資料夾：D:\\x`,
    );
  });
});

describe("systemPrompt and Python", () => {
  const ai = defaultData().settings.ai;

  it("tells the model about the bundled Python after the base prompt", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      true,
    );
    expect(text.startsWith(DEFAULT_SYSTEM_PROMPT)).toBe(true);
    expect(text).toContain("Python 3.15");
    for (const name of [
      "python-docx",
      "python-pptx",
      "openpyxl",
      "pymupdf",
      "pandas",
      "matplotlib",
      "pillow",
    ])
      expect(text).toContain(name);
    expect(text).toContain("不能再安裝其他套件");
    expect(text).toContain("工作資料夾：D:\\x");
  });

  it("adds it to a student's own prompt too", () => {
    const own = { ...ai, systemPrompt: "只用英文" };
    const text = systemPrompt(own, "D:\\x", true, true);
    expect(text.startsWith("只用英文\n\n")).toBe(true);
    expect(text).toContain("pymupdf");
  });

  it("says Python is missing in one line when it is", () => {
    const own = { ...ai, systemPrompt: "只用英文" };
    const text = systemPrompt(own, "D:\\x", false, true);
    expect(text).toContain("這台電腦沒有可用的 Python");
    expect(text).not.toContain("pymupdf");
  });
});

describe("systemPrompt and web search", () => {
  const ai = defaultData().settings.ai;

  it("tells the model to use web_search and cite sources when a key exists", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      true,
    );
    expect(text).toContain("web_search");
    expect(text).toContain("來源網址");
    expect(text).not.toContain(NO_KEY);
  });

  it("names no web_search and says where to paste the key without one", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      false,
    );
    expect(text).not.toContain("web_search");
    expect(text).toContain(NO_KEY);
    expect(text).toContain("read_webpage");
    expect(text).toContain("export_pdf");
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
