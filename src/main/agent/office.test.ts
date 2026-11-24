import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasBundledPython, pythonEnv } from "./python";

/*
 * The Markdown-to-Office scripts of the make-documents skill, run with the bundled Python on a
 * sample file; the output is then opened with the library that reads it. Skipped when the
 * bundled Python has not been built (`pnpm python`).
 */

vi.setConfig({ testTimeout: 30_000 });

const pythonDir = path.resolve("build", "python");
const skill = path.resolve("resources", "skills", "make-documents");
const python = path.join(pythonDir, "python.exe");

const SAMPLE = `# 期中報告

王小明　統計學

## 重點

- 第一點 **粗體** 和 *斜體*
  - 子項目
- 第二點

1. 步驟一
2. 步驟二

![圖](chart.png)

## 成績

| 姓名 | 分數 |
| --- | --- |
| 小明 | 90 |
| 小華 | 85 |
| 平均 | =AVERAGE(B2:B3) |

## 附表

| 項目 | 數量 |
| --- | --- |
| 筆 | 3 |
`;

describe.skipIf(!hasBundledPython(pythonDir, existsSync))(
  "md_to_docx, md_to_pptx and md_to_xlsx",
  () => {
    let dir: string;
    let env: NodeJS.ProcessEnv;
    const run = (args: string[]) =>
      execFileSync(python, args, { env, encoding: "utf8" });

    beforeAll(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), "office-"));
      env = { ...process.env, ...pythonEnv(pythonDir, dir, process.env) };
      await writeFile(path.join(dir, "in.md"), SAMPLE);
      run([
        "-c",
        `from PIL import Image; Image.new("RGB", (80, 40), "red").save(r"${path.join(dir, "chart.png")}")`,
      ]);
    });

    it("md_to_docx makes a Word file with the headings, lists, table, image and font", () => {
      const out = path.join(dir, "out.docx");
      run([path.join(skill, "md_to_docx.py"), path.join(dir, "in.md"), out]);
      const report = run([
        "-c",
        `
import docx, json
d = docx.Document(r"${out}")
print(json.dumps({
  "headings": [p.text for p in d.paragraphs if p.style.name.startswith("Heading")],
  "text": "\\n".join(p.text for p in d.paragraphs),
  "bold": any(r.bold for p in d.paragraphs for r in p.runs),
  "tables": [[c.text for c in row.cells] for row in d.tables[0].rows],
  "images": len(d.inline_shapes),
  "font": d.styles["Normal"].element.rPr.rFonts.get("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}eastAsia"),
}, ensure_ascii=False))`,
      ]);
      const r = JSON.parse(report) as {
        headings: string[];
        text: string;
        bold: boolean;
        tables: string[][];
        images: number;
        font: string;
      };
      expect(r.headings).toEqual(["期中報告", "重點", "成績", "附表"]);
      expect(r.text).toContain("1. 步驟一");
      expect(r.text).toContain("第一點 粗體 和 斜體");
      expect(r.bold).toBe(true);
      expect(r.tables[0]).toEqual(["姓名", "分數"]);
      expect(r.images).toBe(1);
      expect(r.font).toBe("Microsoft JhengHei");
    });

    it("md_to_pptx starts a slide at # and ##", () => {
      const out = path.join(dir, "out.pptx");
      run([path.join(skill, "md_to_pptx.py"), path.join(dir, "in.md"), out]);
      const titles = JSON.parse(
        run([
          "-c",
          `
import pptx, json
p = pptx.Presentation(r"${out}")
print(json.dumps([s.shapes.title.text_frame.text for s in p.slides], ensure_ascii=False))`,
        ]),
      ) as string[];
      expect(titles).toEqual(["期中報告", "重點", "成績", "附表"]);
    });

    it("md_to_xlsx makes a sheet per table, named after its heading", () => {
      const out = path.join(dir, "out.xlsx");
      run([path.join(skill, "md_to_xlsx.py"), path.join(dir, "in.md"), out]);
      const r = JSON.parse(
        run([
          "-c",
          `
import openpyxl, json
w = openpyxl.load_workbook(r"${out}")
ws = w["成績"]
print(json.dumps({"names": w.sheetnames, "b2": ws["B2"].value, "b4": ws["B4"].value, "font": ws["A1"].font.name}, ensure_ascii=False))`,
        ]),
      ) as { names: string[]; b2: number; b4: string; font: string };
      expect(r.names).toEqual(["成績", "附表"]);
      expect(r.b2).toBe(90);
      expect(r.b4).toBe("=AVERAGE(B2:B3)");
      expect(r.font).toBe("Microsoft JhengHei");
    });
  },
);

test("the 整理檔案 skill points to summarize_files", async () => {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(
    path.resolve("resources", "skills", "organize-files", "SKILL.md"),
    "utf8",
  );
  expect(text).toContain("summarize_files");
});
