import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasBundledPython, pythonEnv } from "../python";
import { summarizeTools, type SummarizeRequest } from "./summarize";

vi.setConfig({ testTimeout: 30_000 });

const pythonDir = path.resolve("build", "python");
const hasPython = hasBundledPython(pythonDir, existsSync);

async function setup(options: { python?: boolean; answer?: string } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sum-"));
  const root = path.join(dir, "工作");
  await mkdir(root, { recursive: true });
  const env = { ...process.env, ...pythonEnv(pythonDir, dir, process.env) };
  const requests: { request: SummarizeRequest; signal?: AbortSignal }[] = [];
  const tool = summarizeTools({
    root: () => root,
    python:
      options.python === false
        ? null
        : {
            exe: path.join(pythonDir, "python.exe"),
            script: path.resolve("resources", "scripts", "read_document.py"),
            env,
          },
    complete: (request, signal) => {
      requests.push({ request, signal });
      return Promise.resolve(options.answer ?? "摘要");
    },
  })[0] as ToolDefinition;
  const run = async (args: unknown, signal?: AbortSignal) =>
    (
      await tool.execute("1", args, signal, undefined, undefined as never)
    ).content
      .map((c) => (c.type === "text" ? c.text : ""))
      .join("");
  return { root, requests, run, tool };
}

describe("summarize_files without Python", () => {
  it("says so in Traditional Chinese and asks no model", async () => {
    const s = await setup({ python: false });
    await writeFile(path.join(s.root, "a.txt"), "嗨");
    await expect(
      s.run({ paths: ["a.txt"], question: "重點？" }),
    ).rejects.toThrow("沒有可用的 Python");
    expect(s.requests).toEqual([]);
  });
});

describe.skipIf(!hasPython)("summarize_files", () => {
  it("makes one request with every file's text and the question, and returns the answer", async () => {
    const s = await setup({ answer: "甲：導數。乙：積分。" });
    await writeFile(path.join(s.root, "甲.md"), "導數是變化率");
    await writeFile(path.join(s.root, "乙.txt"), "積分是面積");
    const text = await s.run({
      paths: ["甲.md", "乙.txt"],
      question: "各章重點？",
    });
    expect(text).toContain("甲：導數。乙：積分。");
    expect(s.requests).toHaveLength(1);
    const { system, user } = s.requests[0]!.request;
    expect(system).toContain("繁體中文");
    expect(user).toContain("各章重點？");
    expect(user).toContain("甲.md");
    expect(user).toContain("導數是變化率");
    expect(user).toContain("乙.txt");
    expect(user).toContain("積分是面積");
  });

  it("cuts a long file and the total, saying so", async () => {
    const s = await setup();
    await writeFile(path.join(s.root, "長.txt"), "壹".repeat(30_000));
    await s.run({ paths: ["長.txt"], question: "重點？" });
    const user = s.requests[0]!.request.user;
    const kept = user.split("壹").length - 1;
    expect(kept).toBeGreaterThan(19_900);
    expect(kept).toBeLessThanOrEqual(20_000);
    expect(user).toContain("以下省略");

    const names = Array.from({ length: 10 }, (_, i) => `f${i}.txt`);
    for (const n of names)
      await writeFile(path.join(s.root, n), "貳".repeat(19_000));
    await s.run({ paths: names, question: "重點？" });
    const big = s.requests[1]!.request.user;
    expect(big.split("貳").length - 1).toBeLessThanOrEqual(150_000);
    expect(big).toContain("總量");
  });

  it("notes a missing or unreadable file and still answers about the others", async () => {
    const s = await setup();
    await writeFile(path.join(s.root, "a.txt"), "內容");
    await writeFile(path.join(s.root, "b.zip"), "x");
    await s.run({ paths: ["a.txt", "nope.txt", "b.zip"], question: "？" });
    const user = s.requests[0]!.request.user;
    expect(user).toContain("內容");
    expect(user).toMatch(/nope\.txt[^\n]*找不到/);
    expect(user).toMatch(/b\.zip[^\n]*不支援/);
  });

  it("says a scanned file has no text, pointing to read_document, instead of summarizing nothing", async () => {
    const s = await setup({ answer: "甲：導數。" });
    await writeFile(
      path.join(s.root, "甲.md"),
      "導數是變化率，這一段夠長可以算是有文字。",
    );
    const scan = path.join(s.root, "掃描.pdf").replace(/[\\]/g, "/");
    execFileSync(
      path.join(pythonDir, "python.exe"),
      [
        "-c",
        `import pymupdf; d = pymupdf.open(); d.new_page(); d.new_page(); d.save("${scan}")`,
      ],
      { env: { ...process.env, ...pythonEnv(pythonDir, s.root, process.env) } },
    );
    const text = await s.run({
      paths: ["甲.md", "掃描.pdf"],
      question: "重點？",
    });
    expect(s.requests[0]!.request.user).not.toContain("掃描.pdf");
    expect(text).toContain("甲：導數。");
    expect(text).toMatch(/掃描\.pdf.*沒有可擷取的文字/);
    expect(text).toContain("read_document");

    const only = await s.run({ paths: ["掃描.pdf"], question: "重點？" });
    expect(s.requests).toHaveLength(1);
    expect(only).toMatch(/掃描\.pdf.*沒有可擷取的文字/);
    expect(only).toContain("read_document");
  });

  it("refuses when no file could be read", async () => {
    const s = await setup();
    await expect(
      s.run({ paths: ["nope.txt"], question: "？" }),
    ).rejects.toThrow("沒有讀到任何檔案");
    expect(s.requests).toEqual([]);
  });

  it("hands the stop signal to the model call", async () => {
    const s = await setup();
    await writeFile(path.join(s.root, "a.txt"), "內容");
    const controller = new AbortController();
    await s.run({ paths: ["a.txt"], question: "？" }, controller.signal);
    expect(s.requests[0]!.signal).toBe(controller.signal);
  });

  it("refuses an empty list or a question that is empty", async () => {
    const s = await setup();
    await expect(s.run({ paths: [], question: "？" })).rejects.toThrow();
    await expect(s.run({ paths: ["a.txt"], question: "" })).rejects.toThrow();
  });
});
