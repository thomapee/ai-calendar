// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildClient,
  checkPack,
  convertPack,
  extractZhDictionaries,
  placeholders,
} from "./gen-zh-tw.mjs";

const FIXTURE = `
window.__ModuleLoader__.load({
  id: "@deepseek-ai/fixture",
  factory: (require) => {
    const NS = "demo";
    const zh = { "a.b": "新会话 {name}", c: "软件", nested: { deep: "文件" } };
    const en = { "a.b": "New session {name}" };
    const zh$1 = { only: "设置" };
    const dictionaries = { zh: { dict: "配置" }, en: { dict: "Config" } };
    const shared = { base: "基础" };
    const zh$2 = { ...shared, extra: "额外" };
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "a");
      ctx.effect(() => ctx.locale.register("literal.ns", { en: {}, zh: zh$1 }), "b");
      ctx.effect(() => ctx.locale.register("viaVar", dictionaries), "c");
      ctx.effect(() => ctx.locale.register("spread", { zh: zh$2 }), "d");
      ctx.effect(() => ctx.locale.register("threeArg", "zh", { t: "三" }), "e");
      ctx.effect(() => ctx.locale.register("threeArgEn", "en", { t: "three" }), "f");
      ctx.effect(() => child.locale.register("viaChild", { zh: { k: "子" } }), "g");
    }
  },
});
`;

describe("extractZhDictionaries", () => {
  it("collects every zh dictionary by namespace, however it is registered", () => {
    const { dicts, unresolved } = extractZhDictionaries([
      { name: "fixture/lib/client.js", text: FIXTURE },
    ]);
    expect(unresolved).toEqual([]);
    expect(dicts).toEqual({
      demo: { "a.b": "新会话 {name}", c: "软件", nested: { deep: "文件" } },
      "literal.ns": { only: "设置" },
      viaVar: { dict: "配置" },
      spread: { base: "基础", extra: "额外" },
      threeArg: { t: "三" },
      viaChild: { k: "子" },
    });
  });

  it("resolves joined arrays, property reads and for-of locale pairs", () => {
    const text = `
      const tokens = { zh: { goal: "目标" } };
      const zh = { t: tokens.zh.goal, long: ["甲", "乙"].join("\\n") };
      function apply(ctx) {
        ctx.locale.register("joined", { zh, en: {} });
        const dictionaries = [["en", { k: "e" }], ["zh", { k: "中" }]];
        for (const [locale, dict] of dictionaries) ctx.locale.register("loop", locale, dict);
      }`;
    const { dicts, unresolved } = extractZhDictionaries([
      { name: "p/lib/client.js", text },
    ]);
    expect(unresolved).toEqual([]);
    expect(dicts).toEqual({
      joined: { t: "目标", long: "甲\n乙" },
      loop: { k: "中" },
    });
  });

  it("reports a registration it cannot resolve instead of skipping it", () => {
    const text = `const load = () => ({ zh: {} });
      function apply(ctx) { ctx.locale.register("dyn", load()); }`;
    const { unresolved } = extractZhDictionaries([
      { name: "p/lib/client.js", text },
    ]);
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toMatchObject({ file: "p/lib/client.js" });
    expect(unresolved[0].reason).toMatch(/dictionary/);
  });
});

describe("placeholders", () => {
  it("lists brace placeholders and slash commands", () => {
    expect(placeholders("用 {name} 執行 /goal 與 {count}")).toEqual([
      "/goal",
      "{count}",
      "{name}",
    ]);
  });
});

describe("convertPack", () => {
  const dicts = {
    demo: { "a.b": "新会话 {name}", c: "软件", nested: { deep: "权限" } },
    other: { x: "配置文件" },
  };
  // Stand-in for opencc: identity except for one character, so the test does not depend on it.
  const convert = (s) => s.replace("软件", "軟體").replace("权限", "許可權");

  it("converts, applies replacements, then exact string overrides", () => {
    const { pack, stats } = convertPack(dicts, {
      convert,
      replacements: [
        ["許可權", "權限"],
        ["配置", "設定"],
      ],
      strings: { demo: { "a.b": "新對話 {name}" } },
    });
    expect(pack.demo.c).toBe("軟體");
    expect(pack.demo.nested.deep).toBe("權限");
    expect(pack.demo["a.b"]).toBe("新對話 {name}");
    expect(pack.other.x).toBe("設定文件");
    expect(stats).toMatchObject({
      namespaces: 2,
      strings: 4,
      placeholderBreaks: [],
    });
    expect(stats.changed).toBe(4);
  });

  it("flags a conversion that breaks a placeholder", () => {
    const { stats } = convertPack(dicts, {
      convert: (s) => s.replace("{name}", "{nom}"),
      replacements: [],
      strings: {},
    });
    expect(stats.placeholderBreaks).toEqual([
      { ns: "demo", key: "a.b", zh: "新会话 {name}", tw: "新会话 {nom}" },
    ]);
  });
});

describe("checkPack", () => {
  const committed = { a: { k1: "x", k2: "y" }, b: { k: "z" } };

  it("passes when namespaces and keys match", () => {
    const r = checkPack(committed, { a: { k1: "x2", k2: "y" }, b: { k: "z" } });
    expect(r.ok).toBe(true);
    expect(r.valueChanges).toBe(1);
  });

  it("fails on an added namespace, a removed namespace and key changes", () => {
    const r = checkPack(committed, { a: { k1: "x", k3: "n" }, c: { q: "1" } });
    expect(r.ok).toBe(false);
    expect(r.addedNamespaces).toEqual(["c"]);
    expect(r.removedNamespaces).toEqual(["b"]);
    expect(r.addedKeys).toEqual(["a.k3"]);
    expect(r.removedKeys).toEqual(["a.k2"]);
  });
});

describe("planner-ui client bundle", () => {
  const pack = { demo: { "hero.headline": "有什麼想做的？" } };
  const template = "const PACK = /*PACK*/ {};\n//# end";

  it("embeds the pack in the template", () => {
    const out = buildClient(template, pack);
    expect(out).toContain(JSON.stringify(pack));
    expect(out).not.toContain("/*PACK*/");
  });

  it("rejects a template without the pack marker", () => {
    expect(() => buildClient("const x = 1;", pack)).toThrow(/marker/);
  });
});
