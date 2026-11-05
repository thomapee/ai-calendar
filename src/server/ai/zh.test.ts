// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { normalizeName, toTaiwan, toTaiwanDeep } from "./zh";

describe("server-only guard", () => {
  it("refuses to load where a window exists", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {});
    try {
      await expect(import("./zh")).rejects.toThrow("zh.ts is server-only");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("toTaiwan", () => {
  it("converts Simplified to Taiwan usage", () => {
    expect(toTaiwan("老师 软件 视频")).toBe("老師 軟體 影片");
  });

  it("converts 了解 to opencc's 瞭解 (measured; both are valid Taiwan writing)", () => {
    expect(toTaiwan("了解")).toBe("瞭解");
  });
});

describe("toTaiwanDeep", () => {
  it("converts every string in nested values and keeps the rest", () => {
    const input = {
      a: "老师",
      n: 3,
      ok: true,
      z: null,
      list: ["软件", { b: "视频" }],
    };
    expect(toTaiwanDeep(input)).toEqual({
      a: "老師",
      n: 3,
      ok: true,
      z: null,
      list: ["軟體", { b: "影片" }],
    });
  });
});

describe("normalizeName", () => {
  it("folds full-width parentheses and whitespace", () => {
    expect(normalizeName("文學作品導讀（一） ")).toBe(
      normalizeName("文學作品導讀(一)"),
    );
  });

  it("converts Simplified before comparing", () => {
    expect(normalizeName("软件 工程")).toBe(normalizeName("軟體工程"));
  });
});
