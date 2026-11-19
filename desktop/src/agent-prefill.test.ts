// @vitest-environment node
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_PROMPT_LENGTH,
  PrefillQueue,
  checkPrompt,
  prefillScript,
} from "./agent-prefill";

describe("checkPrompt", () => {
  it("accepts a non-blank string up to the plugin's limit", () => {
    expect(checkPrompt("幫我拆解期末報告")).toBe("幫我拆解期末報告");
    expect(checkPrompt("x".repeat(MAX_PROMPT_LENGTH))).toHaveLength(8000);
  });

  it.each([undefined, null, 5, {}, ["x"], "", "   \n", "x".repeat(8001)])(
    "rejects %j",
    (raw) => {
      expect(checkPrompt(raw)).toBeNull();
    },
  );
});

describe("PrefillQueue", () => {
  it("delivers a prompt queued while starting once, on ready", () => {
    const deliver = vi.fn();
    const queue = new PrefillQueue(deliver);
    queue.push("第一個");
    queue.setReady(false);
    expect(deliver).not.toHaveBeenCalled();
    queue.setReady(true);
    expect(deliver).toHaveBeenCalledExactlyOnceWith("第一個");
    // Another ready (a reload, a restart) does not deliver it again.
    queue.setReady(true);
    queue.setReady(false);
    queue.setReady(true);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it("keeps only the newest prompt queued before ready", () => {
    const deliver = vi.fn();
    const queue = new PrefillQueue(deliver);
    queue.push("舊的");
    queue.push("新的");
    queue.setReady(true);
    expect(deliver.mock.calls).toEqual([["新的"]]);
  });

  it("delivers at once while ready, and queues again after dsh goes down", () => {
    const deliver = vi.fn();
    const queue = new PrefillQueue(deliver);
    queue.setReady(true);
    queue.push("馬上");
    expect(deliver).toHaveBeenLastCalledWith("馬上");
    queue.setReady(false);
    queue.push("等一下");
    expect(deliver).toHaveBeenCalledTimes(1);
    queue.setReady(true);
    expect(deliver).toHaveBeenLastCalledWith("等一下");
    expect(deliver).toHaveBeenCalledTimes(2);
  });
});

/**
 * A dsh page stand-in: a composer, and a workspace list that loads later. Like dsh's
 * startSession, the plugin fills the composer only once the workspace is known.
 */
function fakePage(
  opts: {
    composerAfterMs?: number;
    workspaceAfterMs?: number;
    fills?: boolean;
  } = {},
) {
  const composer = { value: "" };
  let hasComposer = false;
  let hasWorkspace = false;
  setTimeout(() => (hasComposer = true), opts.composerAfterMs ?? 0);
  setTimeout(() => (hasWorkspace = true), opts.workspaceAfterMs ?? 0);
  const posted: Array<{ data: unknown; origin: string }> = [];
  const window = {
    location: { origin: "http://127.0.0.1:5200" },
    postMessage(data: { prompt: string }, origin: string) {
      posted.push({ data, origin });
      if (opts.fills !== false && hasWorkspace) composer.value = data.prompt;
    },
  };
  const document = {
    querySelectorAll: () => (hasComposer ? [composer] : []),
    get body() {
      return {
        innerText: hasWorkspace ? "工作區\nAI日曆工作區\n新對話" : "工作區",
      };
    },
  };
  const run = (script: string) =>
    vm.runInNewContext(script, {
      window,
      document,
      setTimeout,
    }) as Promise<boolean>;
  return { run, posted, composer };
}

const READY = { readyText: "AI日曆工作區" };

describe("prefillScript", () => {
  it("waits for the composer, posts to its own window once, and reports it filled", async () => {
    const page = fakePage({ composerAfterMs: 20 });
    const prompt = '請幫我處理這項作業：期末報告\n</script>"\u2028';
    expect(await page.run(prefillScript(prompt, { tickMs: 5, ...READY }))).toBe(
      true,
    );
    expect(page.posted).toEqual([
      {
        data: { type: "planner:prefill", prompt },
        origin: "http://127.0.0.1:5200",
      },
    ]);
  });

  it("does not post before the page shows the workspace (dsh would toast an error)", async () => {
    const page = fakePage({ workspaceAfterMs: 40 });
    expect(await page.run(prefillScript("x", { tickMs: 5, ...READY }))).toBe(
      true,
    );
    expect(page.posted).toHaveLength(1);
  });

  it("lets a newer delivery win: the older script stops posting", async () => {
    const page = fakePage({ workspaceAfterMs: 40 });
    const older = page.run(prefillScript("舊的", { tickMs: 5, ...READY }));
    await new Promise((r) => setTimeout(r, 10));
    const newer = page.run(prefillScript("新的", { tickMs: 5, ...READY }));
    expect(await Promise.all([older, newer])).toEqual([false, true]);
    expect(
      page.posted.map((p) => (p.data as { prompt: string }).prompt),
    ).toEqual(["新的"]);
    expect(page.composer.value).toBe("新的");
  });

  it("posts again a few times while the composer stays empty, then gives up", async () => {
    const page = fakePage({ fills: false });
    expect(await page.run(prefillScript("x", { tickMs: 1, ...READY }))).toBe(
      false,
    );
    expect(page.posted).toHaveLength(5);
  });
});
