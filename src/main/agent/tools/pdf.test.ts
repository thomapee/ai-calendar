import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pdfTools } from "./pdf";
import { runTools } from "./test-run";

const reachOf = (root: string) => ({
  read: [root],
  write: [root],
  privateArea: { dir: path.join(root, "app-data"), except: [] },
});

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pdf-"));
  const root = path.join(dir, "工作");
  const materials = path.join(root, "微積分", "教材");
  const out = path.join(root, "微積分", "作業", "一", "產出");
  await mkdir(materials, { recursive: true });
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "r.html"), "<p>嗨</p>");
  await writeFile(path.join(out, "r.txt"), "x");
  await writeFile(path.join(dir, "outside.html"), "<p>x</p>");
  const printed: { html: string; pdf: string; landscape?: boolean }[] = [];
  const tools = pdfTools({
    root: () => root,
    reach: reachOf(root),
    materialDirs: () => [materials],
    printToPdf: async (html, pdf, opts) => {
      printed.push({ html, pdf, landscape: opts.landscape });
      await writeFile(pdf, "%PDF");
    },
  });
  const run = async (args: Record<string, string | boolean>) =>
    (await runTools(tools, [fauxToolCall("export_pdf", args)]))[0]!;
  return { dir, root, materials, out, printed, run };
}

describe("export_pdf", () => {
  it("prints an absolute html path to a pdf and says where", async () => {
    const s = await setup();
    const pdf = path.join(s.out, "r.pdf");
    const r = await s.run({
      htmlPath: path.join(s.out, "r.html"),
      pdfPath: pdf,
    });
    expect(r).toEqual({ text: `已匯出 PDF：${pdf}`, isError: false });
    expect(s.printed).toEqual([
      { html: path.join(s.out, "r.html"), pdf, landscape: undefined },
    ]);
    expect(await readFile(pdf, "utf8")).toBe("%PDF");
  });

  it("resolves relative paths against the 工作資料夾 and passes landscape", async () => {
    const s = await setup();
    const rel = path.join("微積分", "作業", "一", "產出");
    const r = await s.run({
      htmlPath: path.join(rel, "r.html"),
      pdfPath: path.join(rel, "新", "r.pdf"),
      landscape: true,
    });
    expect(r.isError).toBe(false);
    expect(s.printed[0]!.landscape).toBe(true);
    expect(s.printed[0]!.pdf).toBe(path.join(s.out, "新", "r.pdf"));
  });

  it("refuses paths outside the 工作資料夾", async () => {
    const s = await setup();
    const a = await s.run({
      htmlPath: path.join(s.dir, "outside.html"),
      pdfPath: path.join(s.out, "r.pdf"),
    });
    expect(a).toEqual({ text: "只能讀寫工作資料夾裡的檔案", isError: true });
    const b = await s.run({
      htmlPath: path.join(s.out, "r.html"),
      pdfPath: path.join(s.dir, "x.pdf"),
    });
    expect(b.text).toBe("只能讀寫工作資料夾裡的檔案");
    const c = await s.run({
      htmlPath: path.join("..", "outside.html"),
      pdfPath: path.join(s.out, "r.pdf"),
    });
    expect(c.isError).toBe(true);
    expect(s.printed).toHaveLength(0);
  });

  it("refuses a pdf inside a 教材 folder", async () => {
    const s = await setup();
    const r = await s.run({
      htmlPath: path.join(s.out, "r.html"),
      pdfPath: path.join(s.materials, "r.pdf"),
    });
    expect(r).toEqual({ text: "教材不能修改", isError: true });
    expect(s.printed).toHaveLength(0);
  });

  it("checks the extensions and that the html exists", async () => {
    const s = await setup();
    const pdf = path.join(s.out, "r.pdf");
    const bad = await s.run({
      htmlPath: path.join(s.out, "r.txt"),
      pdfPath: pdf,
    });
    expect(bad.text).toBe("要輸出的檔案必須是 .html 或 .htm");
    const docx = await s.run({
      htmlPath: path.join(s.out, "r.html"),
      pdfPath: path.join(s.out, "r.docx"),
    });
    expect(docx.text).toBe("輸出的檔名必須以 .pdf 結尾");
    const none = await s.run({
      htmlPath: path.join(s.out, "none.html"),
      pdfPath: pdf,
    });
    expect(none.text).toBe("找不到 HTML 檔");
  });

  it("reports a failed print in Chinese", async () => {
    const s = await setup();
    const tools = pdfTools({
      root: () => s.root,
      reach: reachOf(s.root),
      materialDirs: () => [],
      printToPdf: () => Promise.reject(new Error("匯出 PDF 逾時")),
    });
    const [r] = await runTools(tools, [
      fauxToolCall("export_pdf", {
        htmlPath: path.join(s.out, "r.html"),
        pdfPath: path.join(s.out, "r.pdf"),
      }),
    ]);
    expect(r).toEqual({ text: "匯出 PDF 失敗：匯出 PDF 逾時", isError: true });
  });
});

describe("export_pdf failures and stopping", () => {
  const exec = async (
    s: Awaited<ReturnType<typeof setup>>,
    printToPdf: Parameters<typeof pdfTools>[0]["printToPdf"],
    signal?: AbortSignal,
  ) => {
    const tool = pdfTools({
      root: () => s.root,
      reach: reachOf(s.root),
      materialDirs: () => [],
      printToPdf,
    })[0]!;
    return tool.execute(
      "1",
      {
        htmlPath: path.join(s.out, "r.html"),
        pdfPath: path.join(s.out, "r.pdf"),
      },
      signal,
      undefined,
      undefined as never,
    );
  };

  it.each(["EBUSY", "EPERM"])(
    "says to close the open PDF on %s",
    async (code) => {
      const s = await setup();
      const failing = () =>
        Promise.reject(
          Object.assign(new Error(`${code}: resource busy or locked`), {
            code,
          }),
        );
      await expect(exec(s, failing)).rejects.toThrow(
        "PDF 正在被其他程式開著，請先關掉再匯出",
      );
    },
  );

  it("passes the signal to the printer", async () => {
    const s = await setup();
    const controller = new AbortController();
    let got: AbortSignal | undefined;
    await exec(
      s,
      (_h, _p, _o, signal) => {
        got = signal;
        return Promise.resolve();
      },
      controller.signal,
    );
    expect(got).toBe(controller.signal);
  });

  it("answers 已停止 when stopped, whatever the printer says", async () => {
    const s = await setup();
    const controller = new AbortController();
    let started!: () => void;
    const printing = new Promise<void>((r) => (started = r));
    const p = exec(
      s,
      () =>
        new Promise((_res, rej) => {
          controller.signal.addEventListener("abort", () =>
            rej(new Error("Object has been destroyed")),
          );
          started();
        }),
      controller.signal,
    );
    await printing;
    controller.abort();
    await expect(p).rejects.toThrow("已停止");
  });
});
