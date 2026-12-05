import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { z } from "zod";
import { ActionError } from "../../actions";
import { addEvent } from "../../actions/test-helpers";
import { input, openTempStore } from "../../actions/test-helpers";
import { aiChanges, appTool, brief, MAX_OUTPUT_BYTES } from "./define";
import { runTools } from "./test-run";

describe("aiChanges", () => {
  it("labels the undo entry as the AI's", async () => {
    const store = await openTempStore();
    await addEvent(aiChanges(store), { ...input, title: "打工" });
    expect(store.data.events).toHaveLength(1);
    expect(await store.undo()).toBe("AI 新增行程：打工");
  });
});

describe("appTool", () => {
  const seen: unknown[] = [];
  const echo = appTool({
    name: "echo_test",
    label: "回聲",
    description: "Echoes a title.",
    params: z.object({ title: z.string() }),
    run: (args) => {
      seen.push(args);
      return Promise.resolve(`收到 ${args.title}`);
    },
  });
  const refuse = appTool({
    name: "refuse_test",
    label: "拒絕",
    description: "Always refuses.",
    params: z.object({}),
    run: () => Promise.reject(new ActionError("找不到這個行程")),
  });
  const crash = appTool({
    name: "crash_test",
    label: "當機",
    description: "Always fails unexpectedly.",
    params: z.object({}),
    run: () => Promise.reject(new Error("secret internals")),
  });
  beforeEach(() => {
    seen.length = 0;
  });

  it("passes valid arguments and returns the text", async () => {
    const results = await runTools(
      [echo],
      [fauxToolCall("echo_test", { title: "x" })],
    );
    expect(seen).toEqual([{ title: "x" }]);
    expect(results).toEqual([{ text: "收到 x", isError: false }]);
  });

  it("refuses invalid arguments before running", async () => {
    const results = await runTools(
      [echo],
      [fauxToolCall("echo_test", { title: { a: 1 } })],
    );
    expect(seen).toEqual([]);
    expect(results[0]?.isError).toBe(true);
  });

  it("gives the model an action's refusal and hides other errors", async () => {
    const results = await runTools(
      [refuse, crash],
      [fauxToolCall("refuse_test", {}), fauxToolCall("crash_test", {})],
    );
    expect(results[0]).toMatchObject({ isError: true });
    expect(results[0]?.text).toContain("找不到這個行程");
    expect(results[1]).toMatchObject({ isError: true });
    expect(results[1]?.text).toContain("發生錯誤，請再試一次");
    expect(results[1]?.text).not.toContain("secret");
  });
});

describe("appTool and the abort signal", () => {
  it("hands Pi's signal to run as the context", async () => {
    let got: AbortSignal | undefined;
    const tool = appTool({
      name: "signal_test",
      label: "訊號",
      description: "Records its signal.",
      params: z.object({}),
      run: (_args, ctx) => {
        got = ctx?.signal;
        return Promise.resolve("好");
      },
    });
    const controller = new AbortController();
    await tool.execute(
      "1",
      {},
      controller.signal,
      undefined,
      undefined as never,
    );
    expect(got).toBe(controller.signal);
  });

  it("gives run a signal in a real session too", async () => {
    let got: unknown;
    const tool = appTool({
      name: "signal_session_test",
      label: "訊號",
      description: "Records its signal.",
      params: z.object({}),
      run: (_args, ctx) => {
        got = ctx?.signal;
        return Promise.resolve("好");
      },
    });
    await runTools([tool], [fauxToolCall("signal_session_test", {})]);
    expect(got).toBeInstanceOf(AbortSignal);
  });
});

describe("appTool output", () => {
  const long = appTool({
    name: "long_test",
    label: "長",
    description: "Returns a lot.",
    params: z.object({}),
    run: () => Promise.resolve(("字".repeat(99) + "\n").repeat(400)),
  });

  it("caps the text at Pi's 50KB in whole lines and ends with how to narrow the request", async () => {
    const results = await runTools([long], [fauxToolCall("long_test", {})]);
    const text = results[0]!.text;
    const [kept, note] = text.split("\n…");
    expect(Buffer.byteLength(kept!)).toBeLessThanOrEqual(MAX_OUTPUT_BYTES);
    expect(Buffer.byteLength(kept!)).toBeGreaterThan(MAX_OUTPUT_BYTES - 400);
    expect(kept!.split("\n").every((l) => l === "字".repeat(99))).toBe(true);
    expect(note).toContain("縮小範圍");
  });

  it("uses Pi's own byte limit", async () => {
    const { DEFAULT_MAX_BYTES } =
      await import("@earendil-works/pi-coding-agent");
    expect(MAX_OUTPUT_BYTES).toBe(DEFAULT_MAX_BYTES);
  });

  it("leaves a text under the cap alone", async () => {
    const short = appTool({
      name: "short_test",
      label: "短",
      description: "Returns a little.",
      params: z.object({}),
      run: () => Promise.resolve("好"),
    });
    expect(
      (await runTools([short], [fauxToolCall("short_test", {})]))[0]!.text,
    ).toBe("好");
  });

  it("returns images beside the text", async () => {
    const tool = appTool({
      name: "image_test",
      label: "圖",
      description: "Returns an image.",
      params: z.object({}),
      run: () =>
        Promise.resolve({
          text: "有圖",
          images: [
            { type: "image" as const, data: "AAAA", mimeType: "image/png" },
          ],
        }),
    });
    const result = await tool.execute(
      "1",
      {},
      undefined,
      undefined,
      undefined as never,
    );
    expect(result.content).toEqual([
      { type: "text", text: "有圖" },
      { type: "image", data: "AAAA", mimeType: "image/png" },
    ]);
  });

  it("sends the model no additionalProperties noise", () => {
    expect(JSON.stringify(long.parameters)).not.toContain(
      "additionalProperties",
    );
  });
});

test("brief gives a tool a new description and drops its parameters' own", () => {
  const tool = brief(
    {
      name: "t",
      label: "t",
      description: "long",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path to the file" },
          edits: {
            type: "array",
            description: "Edits",
            items: {
              type: "object",
              properties: { description: { type: "string" } },
            },
          },
        },
      },
      execute: () => Promise.resolve({ content: [], details: undefined }),
    } as never,
    "short",
  );
  expect(tool.description).toBe("short");
  expect(tool.parameters).toEqual({
    type: "object",
    properties: {
      path: { type: "string" },
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: { description: { type: "string" } },
        },
      },
    },
  });
});
