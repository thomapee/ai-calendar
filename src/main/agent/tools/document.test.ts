import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasBundledPython, pythonEnv } from "../python";
import { documentTools, withDocuments } from "./document";

// Python and Pi start slowly on a cold, busy machine.
vi.setConfig({ testTimeout: 30_000 });

const pythonDir = path.resolve("build", "python");
const scripts = path.resolve("resources", "scripts");
const hasPython = hasBundledPython(pythonDir, existsSync);

type Out = { content: { type: string; text?: string }[] };

async function setup(withPython = true) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "doc-"));
  const root = path.join(dir, "工作");
  const materials = path.join(root, "微積分", "教材");
  await mkdir(materials, { recursive: true });
  const env = { ...process.env, ...pythonEnv(pythonDir, dir, process.env) };
  const tools = documentTools({
    root: () => root,
    reach: {
      read: [root],
      write: [root],
    },
    python: withPython
      ? {
          exe: path.join(pythonDir, "python.exe"),
          script: path.join(scripts, "read_document.py"),
        }
      : null,
  });
  const tool = tools[0] as ToolDefinition;
  const run = async (args: unknown) =>
    (await tool.execute(
      "1",
      args,
      undefined,
      undefined,
      undefined as never,
    )) as Out;
  const text = async (args: unknown) =>
    (await run(args)).content.map((c) => c.text ?? "").join("");
  /** Makes fixtures with the bundled Python itself. */
  const make = (code: string) =>
    execFileSync(path.join(pythonDir, "python.exe"), ["-c", code], {
      env,
      encoding: "utf8",
    });
  return { dir, root, materials, run, text, make, tool };
}

describe("read_document without Python", () => {
  it("says so in Traditional Chinese", async () => {
    const s = await setup(false);
    await writeFile(path.join(s.root, "a.txt"), "嗨");
    await expect(s.text({ path: "a.txt" })).rejects.toThrow(
      "沒有可用的 Python",
    );
  });
});

describe.skipIf(!hasPython)("read_document", () => {
  it("reads docx, pptx and xlsx", async () => {
    const s = await setup();
    const f = (n: string) => path.join(s.root, n).replace(/\\/g, "/");
    s.make(`
import docx, pptx, openpyxl
d = docx.Document(); d.add_heading("第一章", 1); d.add_paragraph("導數的定義"); d.save("${f("a.docx")}")
p = pptx.Presentation(); sl = p.slides.add_slide(p.slide_layouts[1])
sl.shapes.title.text = "極限的概念與應用範例"; sl.placeholders[1].text = "夾擠定理讓我們求出許多極限"; p.save("${f("a.pptx")}")
w = openpyxl.Workbook(); w.active.title = "成績"; w.active.append(["姓名", "分數"]); w.active.append(["小明", 90]); w.save("${f("a.xlsx")}")
`);
    expect(await s.text({ path: "a.docx" })).toMatch(/第一章[\s\S]*導數的定義/);
    expect(await s.text({ path: "a.pptx" })).toContain("夾擠定理");
    const sheet = await s.text({ path: "a.xlsx" });
    expect(sheet).toContain("成績");
    expect(sheet).toContain("小明\t90");
  });

  it("reads a docx whose paragraphs have no style, as Google Docs and pandoc make them", async () => {
    const s = await setup();
    const f = path.join(s.root, "無樣式.docx").replace(/\\/g, "/");
    s.make(`
import docx, zipfile, io
buf = io.BytesIO(); d = docx.Document(); d.add_paragraph("沒有樣式的段落"); d.save(buf)
src = zipfile.ZipFile(buf)
with zipfile.ZipFile("${f}", "w") as out:
    for item in src.infolist():
        data = src.read(item.filename)
        if item.filename == "word/styles.xml":
            data = b'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'
        out.writestr(item, data)
`);
    expect(await s.text({ path: "無樣式.docx" })).toContain("沒有樣式的段落");
  });

  it("reads an html page's text and the prose its scripts hold, not their code", async () => {
    const s = await setup();
    await writeFile(
      path.join(s.root, "a.html"),
      `<html><head><title>標題</title><style>p{color:red}</style></head>
<body><h1>互動教材</h1><p>第一段&amp;說明</p>
<script>const CONTENT = {"ch1": "# 第一章\\n\\n生成式 AI 是工具，不是魔法。"};
function go(){ if (a) { b = "x"; } }</script></body></html>`,
    );
    const text = await s.text({ path: "a.html" });
    expect(text).toMatch(/互動教材\s+第一段&說明/);
    expect(text).toContain("# 第一章\n\n生成式 AI 是工具，不是魔法。");
    expect(text).not.toContain("color");
    expect(text).not.toContain("function");
  });

  it("gives every page of a PDF that fits in one call, and some by pages", async () => {
    const s = await setup();
    const pdf = path.join(s.materials, "課本.pdf").replace(/\\/g, "/");
    s.make(`
import pymupdf as fitz
d = fitz.open()
for i in range(25):
    d.new_page().insert_text((72, 72), "Chapter page %d with enough text to count as text, really." % (i + 1))
d.save("${pdf}")
`);
    const first = await s.text({ path: s.materials + "\\課本.pdf" });
    expect(first).toContain("page 1 ");
    expect(first).toContain("page 25 ");
    expect(first).toContain("共 25 頁，這次讀了第 1–25 頁）");
    const rest = await s.text({
      path: path.join(s.materials, "課本.pdf"),
      pages: "21-25",
    });
    expect(rest).toContain("page 21 ");
    expect(rest).toContain("page 25 ");
    expect(rest).not.toContain("page 20 ");
    await expect(
      s.text({ path: path.join(s.materials, "課本.pdf"), pages: "abc" }),
    ).rejects.toThrow("頁碼");
  });

  it("reads a section of a PDF as its pages, with the picture of a page that is mostly figure", async () => {
    const s = await setup();
    const pdf = path.join(s.root, "講義.pdf").replace(/\\/g, "/");
    s.make(`
import pymupdf
d = pymupdf.open()
d.new_page().insert_text((72, 72), "Introduction to statistics, with enough text to count.")
p = d.new_page(); p.insert_text((72, 72), "Regression"); p.draw_rect(pymupdf.Rect(100, 100, 400, 400), fill=(0, 0, 1))
d.new_page().insert_text((72, 72), "Regression results: the slope tells how y moves with x.")
d.new_page().insert_text((72, 72), "Summary of the course, with enough text to count as text.")
d.save("${pdf}")
`);
    const out = await s.run({ path: "講義.pdf", section: "Regression" });
    const text = out.content.map((c) => c.text ?? "").join("");
    expect(text).toContain("--- 第 2 頁 ---");
    expect(text).toContain("--- 第 3 頁 ---");
    expect(text).not.toContain("Summary");
    expect(text).toContain("標題有「Regression」的是第 2、3 頁）");
    expect(out.content.filter((c) => c.type === "image")).toHaveLength(1);
  });

  it("stops before the 50KB cap and names the last page it read", async () => {
    const s = await setup();
    const pdf = path.join(s.root, "厚.pdf").replace(/\\/g, "/");
    s.make(`
import pymupdf
d = pymupdf.open()
for i in range(30):
    p = d.new_page()
    p.insert_textbox(pymupdf.Rect(40, 40, 560, 800), ("Page %d " % (i + 1)) + "word " * 700, fontsize=4)
d.save("${pdf}")
`);
    const titles = await s.text({ path: "厚.pdf" });
    expect(titles).toContain("各頁標題");
    expect(titles).toMatch(/\n第 2 頁：Page 2 word/);
    const page = await s.text({ path: "厚.pdf", section: "Page 3" });
    expect(page).toContain("--- 第 3 頁 ---");
    expect(page).not.toContain("第 30 頁");
    const text = await s.text({ path: "厚.pdf", pages: "1-30" });
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(50 * 1024);
    const read = /這次讀了第 1–(\d+) 頁/.exec(text);
    expect(read).not.toBeNull();
    const last = Number(read![1]);
    expect(last).toBeGreaterThan(1);
    expect(last).toBeLessThan(30);
    expect(text).toContain(`Page ${last} `);
    expect(text).not.toContain(`Page ${last + 1} `);
    expect(text).toContain(`"${last + 1}-30"`);
    expect(text).not.toContain("內容太長");
    const next = await s.text({
      path: "厚.pdf",
      pages: `${last + 1}-${last + 1}`,
    });
    expect(next).toContain(`Page ${last + 1} `);
  });

  it("reads a long docx in chunks until all of it is read", async () => {
    const s = await setup();
    const docx = path.join(s.root, "長.docx").replace(/\\/g, "/");
    s.make(`
from docx import Document
d = Document()
for _ in range(40): d.add_paragraph("壹" * 1000)
d.save("${docx}")
`);
    const first = await s.text({ path: "長.docx", pages: "1" });
    expect(Buffer.byteLength(first)).toBeLessThanOrEqual(50 * 1024);
    expect(first).toMatch(/共 \d+ 段/);
    const total = Number(/共 (\d+) 段/.exec(first)![1]);
    expect(total).toBeGreaterThan(1);
    let all = first.split("壹").length - 1;
    for (let n = 2; n <= total; n++)
      all +=
        (await s.text({ path: "長.docx", pages: String(n) })).split("壹")
          .length - 1;
    expect(all).toBe(40_000);
    expect(
      await s.text({ path: "長.docx", pages: String(total) }),
    ).not.toContain("要看其他的");
  });

  it("lists the headings of the 段 not read yet, not those in code blocks", async () => {
    const s = await setup();
    const docx = path.join(s.root, "書.docx").replace(/\\/g, "/");
    s.make(`
from docx import Document
d = Document()
for ch in range(1, 4):
    d.add_heading("第 %d 章 標題" % ch, 1)
    for _ in range(15): d.add_paragraph("壹" * 1000)
d.add_paragraph("\`\`\`"); d.add_paragraph("# 程式裡的註解"); d.add_paragraph("\`\`\`")
d.save("${docx}")
`);
    const first = await s.text({ path: "書.docx", pages: "1" });
    expect(first).toContain("# 第 1 章 標題");
    expect(first).toMatch(/後面各段的標題：\n第 \d+ 段：第 2 章 標題/);
    expect(first).toMatch(/第 \d+ 段：第 3 章 標題/);
    expect(first).not.toContain("程式裡的註解");
    expect(Buffer.byteLength(first)).toBeLessThanOrEqual(50 * 1024);
  });

  it("gives a long document's headings and lengths first, then the parts asked for", async () => {
    const s = await setup();
    const docx = path.join(s.root, "課本.docx").replace(/\\/g, "/");
    s.make(`
from docx import Document
d = Document()
for ch in range(1, 4):
    d.add_heading("第 %d 章 標題" % ch, 1)
    for _ in range(6): d.add_paragraph("壹" * 1000)
    d.add_heading("重點回顧", 2)
    d.add_paragraph("回顧內容 %d" % ch)
d.add_paragraph("\`\`\`"); d.add_paragraph("# 程式裡的註解"); d.add_paragraph("\`\`\`")
d.save("${docx}")
`);
    const outline = await s.text({ path: "課本.docx" });
    expect(outline).toContain("太長不一次給全文");
    expect(outline).toMatch(
      /\n第 1 章 標題（6\.\d 千字）\n {2}重點回顧（\d+ 字）/,
    );
    expect(outline).not.toContain("壹");
    expect(outline).not.toContain("程式裡的註解");

    const recaps = await s.text({ path: "課本.docx", section: "重點回顧" });
    expect(recaps.split("--- 重點回顧 ---")).toHaveLength(4);
    expect(recaps).toContain("回顧內容 3");
    expect(recaps).not.toContain("壹");

    const chapter = await s.text({ path: "課本.docx", section: "第 2 章" });
    expect(chapter).toContain("--- 第 2 章 標題 ---");
    expect(chapter).toContain("回顧內容 2");
    expect(chapter).not.toContain("回顧內容 1");
    expect(chapter).not.toContain("--- 重點回顧 ---");

    expect(await s.text({ path: "課本.docx", section: "第 9 章" })).toMatch(
      /找不到標題有「第 9 章」的部分。標題如下：\n\n第 1 章 標題/,
    );

    const found = await s.text({
      path: "課本.docx",
      find: "回顧內容 2|沒有的字",
    });
    expect(found).toContain("出現 1 次");
    expect(found).toContain("--- 〔重點回顧〕 ---\n");
    expect(found).toContain("回顧內容 2");
    expect(await s.text({ path: "課本.docx", find: "沒有的字" })).toContain(
      "找不到「沒有的字」",
    );
  });

  it("returns an image for a page with little text, and leaves 教材 untouched", async () => {
    const s = await setup();
    const pdf = path.join(s.materials, "掃描.pdf").replace(/\\/g, "/");
    s.make(`
import pymupdf as fitz
d = fitz.open()
p = d.new_page(); p.draw_rect(fitz.Rect(50, 50, 300, 300), fill=(0, 0, 1))
d.save("${pdf}")
`);
    const before = await readdir(s.materials);
    const out = await s.run({ path: path.join(s.materials, "掃描.pdf") });
    const image = out.content.find((c) => c.type === "image") as
      { data: string; mimeType: string } | undefined;
    expect(image?.mimeType).toMatch(/^image\//);
    expect(image!.data.length).toBeGreaterThan(100);
    expect(out.content[0]!.text).toContain("附圖");
    expect(await readdir(s.materials)).toEqual(before);
  });

  it("shows a PDF page's figure, and every page when asked", async () => {
    const s = await setup();
    const pdf = path.join(s.root, "圖.pdf").replace(/\\/g, "/");
    s.make(`
import pymupdf as fitz
d = fitz.open()
text = "This page has plenty of words to count as a page of text, and a picture."
p = d.new_page(); p.insert_text((72, 72), text)
pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 64, 64), 0); pix.clear_with(120)
p.insert_image(fitz.Rect(72, 100, 400, 400), pixmap=pix)
d.new_page().insert_text((72, 72), text.replace("a picture", "no picture"))
d.save("${pdf}")
`);
    const images = (out: { content: { type: string }[] }) =>
      out.content.filter((c) => c.type === "image").length;
    const auto = await s.run({ path: "圖.pdf" });
    expect(images(auto)).toBe(1);
    expect(auto.content[0]!.text).toContain("這頁有圖");
    const all = await s.run({ path: "圖.pdf", pageImages: true });
    expect(images(all)).toBe(2);
  });

  it("reads a slide's chart data, grouped text and large pictures, and a Word file's pictures", async () => {
    const s = await setup();
    const f = (n: string) => path.join(s.root, n).replace(/\\/g, "/");
    s.make(`
import os, docx, pptx
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches
from PIL import Image
Image.frombytes("RGB", (200, 200), os.urandom(200 * 200 * 3)).save("${f("noise.png")}")
p = pptx.Presentation(); sl = p.slides.add_slide(p.slide_layouts[6])
data = CategoryChartData(); data.categories = ["一月", "二月"]; data.add_series("銷售", (10, 20))
sl.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1), Inches(4), Inches(3), data)
group = sl.shapes.add_group_shape()
group.shapes.add_textbox(Inches(5), Inches(1), Inches(3), Inches(1)).text_frame.text = "群組裡的說明文字，長度足夠算是一段文字內容"
sl.shapes.add_picture("${f("noise.png")}", Inches(1), Inches(4), Inches(5), Inches(3))
two = p.slides.add_slide(p.slide_layouts[6])
two.shapes.add_textbox(Inches(1), Inches(0), Inches(8), Inches(1)).text_frame.text = "左圖是實驗組的結果，右圖是對照組的結果，請比較兩者的差異"
two.shapes.add_picture("${f("noise.png")}", Inches(0.5), Inches(1.5), Inches(4.5), Inches(3))
two.shapes.add_picture("${f("noise.png")}", Inches(5), Inches(1.5), Inches(4.5), Inches(3))
two.shapes.add_picture("${f("noise.png")}", Inches(9), Inches(7), Inches(0.5), Inches(0.5))
p.save("${f("a.pptx")}")
d = docx.Document(); d.add_paragraph("實驗結果如下，見〔圖片 5〕與〔圖片 1〕"); d.add_picture("${f("noise.png")}"); d.save("${f("a.docx")}")
`);
    const slide = await s.run({ path: "a.pptx" });
    expect(slide.content[0]!.text).toContain("二月 | 20");
    expect(slide.content[0]!.text).toContain("群組裡的說明文字");
    // Both large pictures of the second slide, not its small one.
    expect(slide.content.filter((c) => c.type === "image")).toHaveLength(3);
    const word = await s.run({ path: "a.docx" });
    // The document's own 〔圖片 k〕 is text, not a picture of it.
    expect(word.content[0]!.text).toContain("見〔圖片 5〕與〔圖片 1〕");
    expect(word.content[0]!.text).toMatch(/〔圖片 1〕[\s\S]*〔圖片 1〕/);
    expect(word.content.filter((c) => c.type === "image")).toHaveLength(1);
  });

  it("says a file is missing or of a kind it cannot read", async () => {
    const s = await setup();
    await expect(s.text({ path: "nope.pdf" })).rejects.toThrow("找不到檔案");
    await writeFile(path.join(s.root, "a.zip"), "x");
    await expect(s.text({ path: "a.zip" })).rejects.toThrow("不支援");
  });
});

describe("withDocuments", () => {
  const fake = (name: string, calls: unknown[]) =>
    ({
      name,
      label: name,
      description: name,
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, [name]: { type: "string" } },
      },
      execute: (_id: string, params: unknown) => {
        calls.push([name, params]);
        return Promise.resolve({ content: [], details: undefined });
      },
    }) as unknown as ToolDefinition;

  it("sends documents to the document reader and other files to Pi's read, each with its own arguments", async () => {
    const calls: unknown[] = [];
    const read = withDocuments(fake("offset", calls), {
      ...fake("pages", calls),
      parameters: {
        type: "object",
        properties: { pages: { type: "string" }, pageImages: {} },
      },
    });
    expect(read.name).toBe("offset");
    expect(
      Object.keys(
        (read.parameters as unknown as { properties: object }).properties,
      ),
    ).toEqual(["path", "offset", "pages", "pageImages"]);
    const run = (params: object) =>
      read.execute("1", params, undefined, undefined, undefined as never);
    await run({ path: "報告.PDF", pages: "2", offset: 5 });
    await run({ path: "筆記.txt", offset: 5, pages: "2" });
    await run({ path: "海報.html", find: "標題" });
    await run({ path: "海報.html", offset: 1, limit: 80 });
    expect(calls).toEqual([
      ["pages", { path: "報告.PDF", pages: "2" }],
      ["offset", { path: "筆記.txt", offset: 5 }],
      ["pages", { path: "海報.html", find: "標題" }],
      // Its source, to edit a page the AI wrote.
      ["offset", { path: "海報.html", offset: 1, limit: 80 }],
    ]);
  });
});
