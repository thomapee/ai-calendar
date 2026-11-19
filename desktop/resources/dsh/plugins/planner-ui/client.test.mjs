// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const bundle = fs.readFileSync(path.join(HERE, "client.js"), "utf8");

/** Runs the shipped bundle against a recording fake of the dsh client context. */
function load() {
  const listeners = [];
  const styles = [];
  const mods = [];
  const win = {
    __ModuleLoader__: { load: (m) => mods.push(m) },
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    removeEventListener: (type, fn) => {
      const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    document: {
      createElement: () => ({ remove: () => styles.splice(0) }),
      head: { appendChild: (el) => styles.push(el) },
    },
  };
  win.window = win;
  vm.runInNewContext(bundle, win);
  // Inside the context `window` is the context global, not the sandbox object passed in.
  const self = vm.runInContext("window", win);
  expect(mods).toHaveLength(1);
  const mod = mods[0].factory(() => ({
    createElement: (type, props, ...children) => ({ type, props, children }),
  }));
  const calls = {
    languages: [],
    registered: [],
    slots: {},
    prefill: [],
    disposers: [],
  };
  const slotApi = {
    inject: (_name, fn) => {
      const r = fn();
      if (r && typeof r.next === "function") Array.from(r);
    },
    register: ({ name }, component) => {
      calls.slots[name] = component;
    },
  };
  const ctx = {
    locale: {
      addLanguage: (l) => (calls.languages.push(l), () => {}),
      register: (ns, loc, dict) => (
        calls.registered.push({ ns, loc, dict }),
        () => {}
      ),
    },
    slots: slotApi,
    effect: (fn) => {
      const d = fn();
      if (typeof d === "function") calls.disposers.push(d);
    },
    inject: (_names, fn) =>
      fn({
        effect: ctx.effect,
        uiWorkspace: {
          startSession: (...a) => calls.prefill.push(a),
        },
      }),
  };
  mod.apply(ctx);
  const post = (data, source = self) =>
    listeners
      .filter((l) => l.type === "message")
      .forEach((l) => l.fn({ source, data }));
  return { win, mod, calls, post, listeners, styles };
}

describe("planner-ui client", () => {
  it("registers zh-TW with fallback zh and every pack namespace", () => {
    const { calls } = load();
    expect(calls.languages).toEqual([
      expect.objectContaining({ id: "zh-TW", fallback: "zh" }),
    ]);
    expect(calls.registered.length).toBeGreaterThan(50);
    expect(calls.registered.every((r) => r.loc === "zh-TW")).toBe(true);
    const conversation = calls.registered.find((r) => r.ns === "conversation");
    expect(conversation.dict["hero.headline"]).toBe("有什麼想做的？");
  });

  it("starts a draft session for a valid prefill from this window", () => {
    const { calls, post } = load();
    post({ type: "planner:prefill", prompt: "幫我拆解期末報告" });
    expect(calls.prefill).toEqual([
      [undefined, { prompt: "幫我拆解期末報告", whenDraftExists: "replace" }],
    ]);
  });

  it("ignores messages from another source, other types and non-string prompts", () => {
    const { calls, post, win } = load();
    post({ type: "planner:prefill", prompt: "x" }, { not: "window" });
    post({ type: "planner:prefill", prompt: "x" }, null);
    post({ type: "other", prompt: "x" });
    post({ type: "planner:prefill", prompt: 5 });
    post({ type: "planner:prefill" });
    post(null);
    post("planner:prefill");
    expect(calls.prefill).toEqual([]);
    expect(win).toBeDefined();
  });

  it("refuses a prompt over the cap and an empty one", () => {
    const { calls, post } = load();
    post({ type: "planner:prefill", prompt: "x".repeat(8001) });
    post({ type: "planner:prefill", prompt: "   " });
    expect(calls.prefill).toEqual([]);
    post({ type: "planner:prefill", prompt: "x".repeat(8000) });
    expect(calls.prefill).toHaveLength(1);
  });

  it("brands the sidebar and empties the hero mark", () => {
    const { calls } = load();
    const name = calls.slots["sidebar.brand.name"]();
    expect(JSON.stringify(name)).toContain("AI 代理");
    expect(calls.slots["sidebar.brand.mark"]({ size: 24 })).toBeTruthy();
    expect(calls.slots["conversation.hero.brand.mark"]()).toBeNull();
  });

  it("hides the preview badge and removes listeners on dispose", () => {
    const { calls, listeners, styles } = load();
    expect(styles).toHaveLength(1);
    expect(listeners.filter((l) => l.type === "message")).toHaveLength(1);
    for (const d of calls.disposers) d();
    expect(listeners.filter((l) => l.type === "message")).toHaveLength(0);
    expect(styles).toHaveLength(0);
  });
});
