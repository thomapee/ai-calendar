import path from "node:path";
import { defaultData } from "../store/defaults";
import { DEFAULT_SYSTEM_PROMPT, materialDirs, systemPrompt } from "./prompt";

const SEARCH_LINE =
  "有搜尋和讀取網址的能力時，需要最新或要查證的資訊就用它，回答附上來源；學生貼的網址可以直接讀。";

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

  it("tells the model about the context block and to look things up only as needed", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("<context>");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("需要時才查，只查需要的範圍");
  });

  it("points to summarize_files for many files", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("summarize_files");
  });

  it("keeps the 教材 rule, PowerShell, no asking before changes, and Traditional Chinese", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("教材");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("PowerShell");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("可以復原，所以不用先問");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("繁體中文和台灣的用語");
  });

  it("is slim: how-to details live in the skills", () => {
    expect(DEFAULT_SYSTEM_PROMPT.length).toBeLessThan(600);
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain("export_pdf");
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain("Select-String");
  });

  it("tells the model what an 附件 is", () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain("圖片已經直接給你看了");
  });

  it("names no web tools", () => {
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain("web_search");
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain("read_webpage");
  });

  it("uses the student's own prompt", () => {
    const own = { ...ai, systemPrompt: "只用英文" };
    const text = systemPrompt(own, "D:\\x", false, false);
    expect(text).toBe(
      `只用英文\n\n這台電腦沒有可用的 Python。\n\n工作資料夾：D:\\x`,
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
    expect(text).toMatch(/^python [^\n]*不能再安裝其他套件。$/m);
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

describe("systemPrompt and search", () => {
  const ai = defaultData().settings.ai;

  it("tells the model to search, cite and read pasted links when the built-in tools are on", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      true,
    );
    expect(text).toContain(SEARCH_LINE);
    expect(text).not.toContain("web_search");
  });

  it("says nothing about searching when they are off", () => {
    const text = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      false,
    );
    expect(text).not.toContain("上網");
    expect(text).not.toContain("設定 → AI 貼上 Google");
    expect(text).toContain("<context>");
  });
});

describe("systemPrompt and TronClass", () => {
  const ai = defaultData().settings.ai;

  it("mentions TronClass tools when connected and omits the line otherwise", () => {
    const connected = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      false,
      true,
    );
    expect(connected).toContain("TronClass");
    expect(connected).toContain("tronclass_*");

    const disconnected = systemPrompt(
      { ...ai, systemPrompt: null },
      "D:\\x",
      true,
      false,
      false,
    );
    expect(disconnected).not.toContain("TronClass");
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
