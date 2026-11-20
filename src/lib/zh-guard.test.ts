// @vitest-environment node
import * as OpenCC from "opencc-js/cn2t";
import { guardReply, zhConverters } from "./zh-guard";

const conv = zhConverters(OpenCC);
const guard = (text: string) => guardReply(text, conv);

describe("guardReply", () => {
  it("converts 视频 to 影片", () => {
    expect(guard("这个视频很好")).toBe("這個影片很好");
  });

  it("leaves 了解 and 台灣 unchanged", () => {
    expect(guard("我了解了。")).toBe("我了解了。");
    expect(guard("我在台灣大學讀書。")).toBe("我在台灣大學讀書。");
    for (const t of [
      "我們這週要交報告，服務對象是學生的文件。",
      "後來頭髮變長了，裡面的範圍很大。",
      "Hello, world! 123",
      "",
    ])
      expect(guard(t)).toBe(t);
  });

  it("never touches backtick spans", () => {
    expect(guard("文件在 `C:\\Users\\a\\文件\\软件.md` 里")).toBe(
      "文件在 `C:\\Users\\a\\文件\\软件.md` 裡",
    );
    expect(guard("```\n软件 = 1\n```\n软件")).toBe("```\n软件 = 1\n```\n軟體");
    const code = "```powershell\nGet-ChildItem `\n  -Path 软件\n```";
    expect(guard(`${code}\n这周的软件`)).toBe(`${code}\n這週的軟體`);
    expect(guard("用 `a 软件\n这周")).toBe("用 `a 软件\n這週");
  });

  it("converts each clause on its own", () => {
    expect(guard("服務對象是學生，这周交软件。")).toBe(
      "服務對象是學生，這週交軟體。",
    );
  });
});
