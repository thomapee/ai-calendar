// @vitest-environment node
import { describe, expect, it } from "vitest";
import { toTraditional, zhGuard } from "./zh-guard.js";

describe("zhGuard", () => {
  it("converts Simplified to Taiwan usage", () => {
    expect(zhGuard("这周的软件信息")).toBe("這週的軟體資訊");
  });

  it("leaves 台 in Traditional text alone", () => {
    expect(zhGuard("台灣大學")).toBe("台灣大學");
    expect(zhGuard("我在台灣大學讀書。")).toBe("我在台灣大學讀書。");
  });

  it("returns Traditional text byte-identical", () => {
    for (const t of [
      "我們這週要交報告，服務對象是學生的文件。",
      "後來頭髮變長了，裡面的範圍很大。",
      "了解一下：著作、里程、公里、一隻貓",
      "Hello, world! 123",
      "",
    ])
      expect(zhGuard(t)).toBe(t);
  });

  it("leaves backtick spans untouched", () => {
    expect(zhGuard("文件在 `C:\\Users\\a\\文件\\软件.md` 里")).toBe(
      "文件在 `C:\\Users\\a\\文件\\软件.md` 裡",
    );
    expect(zhGuard("```\n软件 = 1\n```\n软件")).toBe(
      "```\n软件 = 1\n```\n軟體",
    );
  });

  it("keeps a fence closed over a PowerShell continuation backtick", () => {
    const code = "```powershell\nGet-ChildItem `\n  -Path 软件\n```";
    expect(zhGuard(`${code}\n这周的软件`)).toBe(`${code}\n這週的軟體`);
  });

  it("ends an unclosed inline span at the line break", () => {
    expect(zhGuard("用 `a 软件\n这周")).toBe("用 `a 软件\n這週");
  });

  it("converts each clause on its own", () => {
    expect(zhGuard("服務對象是學生，这周交软件。")).toBe(
      "服務對象是學生，這週交軟體。",
    );
  });
});

async function collect(chunks) {
  async function* source() {
    yield* chunks;
  }
  const out = [];
  for await (const ch of toTraditional(source())) out.push(ch);
  return out;
}

describe("toTraditional", () => {
  it("converts buffered text deltas and the block-end text consistently", async () => {
    const block = { type: "text", text: "这周的软件信息。好" };
    const out = await collect([
      { type: "block-start", index: 0, blockType: "text" },
      { type: "text-delta", index: 0, text: "这周" },
      { type: "text-delta", index: 0, text: "的软件" },
      { type: "text-delta", index: 0, text: "信息。好" },
      { type: "block-end", index: 0, block },
      { type: "finish", reason: "stop" },
    ]);
    const deltas = out.filter((c) => c.type === "text-delta");
    expect(deltas.map((c) => c.text).join("")).toBe("這週的軟體資訊。好");
    const end = out.find((c) => c.type === "block-end");
    expect(end.block).toEqual({ type: "text", text: "這週的軟體資訊。好" });
    expect(block.text).toBe("这周的软件信息。好"); // input not mutated
    expect(out.at(-1)).toEqual({ type: "finish", reason: "stop" });
  });

  it("keeps a backtick span across deltas untouched", async () => {
    const out = await collect([
      { type: "text-delta", index: 0, text: "看 `C:\\文件 " },
      { type: "text-delta", index: 0, text: "软件.md` 里面" },
      {
        type: "block-end",
        index: 0,
        block: { type: "text", text: "看 `C:\\文件 软件.md` 里面" },
      },
    ]);
    const text = out
      .filter((c) => c.type === "text-delta")
      .map((c) => c.text)
      .join("");
    expect(text).toBe("看 `C:\\文件 软件.md` 裡面");
    expect(out.at(-1).block.text).toBe(text);
  });

  it("passes tool-call and reasoning deltas through untouched", async () => {
    const tool = {
      type: "tool-call-delta",
      index: 1,
      id: "c1",
      name: "write",
      argumentsDelta: '{"file_path":"软件.md","content":"这周"}',
    };
    const reasoning = { type: "reasoning-delta", index: 2, text: "这周软件" };
    const toolEnd = {
      type: "block-end",
      index: 1,
      block: { type: "tool_use", id: "c1", name: "write", input: {} },
    };
    const out = await collect([tool, reasoning, toolEnd]);
    expect(out[0]).toBe(tool);
    expect(out[1]).toBe(reasoning);
    expect(out[2]).toBe(toolEnd);
  });

  it("flushes pending text before a finish without a block-end", async () => {
    const out = await collect([
      { type: "text-delta", index: 0, text: "软件" },
      { type: "finish", reason: "error" },
    ]);
    expect(out).toEqual([
      { type: "text-delta", index: 0, text: "軟體" },
      { type: "finish", reason: "error" },
    ]);
  });
});
