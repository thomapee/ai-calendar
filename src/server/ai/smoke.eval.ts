import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { openDb } from "../db/client";
import { aiUsage } from "../db/schema";
import { callJson, hasApiKey } from "./deepseek";

const SYSTEM = '只輸出 JSON：{"ok":true,"n":<圖片中的課程數或 0>}';
const schema = z.object({ ok: z.literal(true), n: z.number() });

/** Wraps fetch to keep each response's raw usage, so reasoning tokens can be checked. */
function recordingFetch() {
  const usages: Array<Record<string, unknown> | undefined> = [];
  const impl: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as {
      usage?: Record<string, unknown>;
    } | null;
    usages.push(body?.usage);
    return res;
  };
  return { impl, usages };
}

function reasoningTokens(u: Record<string, unknown> | undefined): number {
  const d = u?.completion_tokens_details as
    { reasoning_tokens?: number } | undefined;
  return d?.reasoning_tokens ?? 0;
}

describe("deepseek smoke (live)", () => {
  it("text call returns valid JSON fast with no reasoning", async () => {
    expect(hasApiKey(), "DEEPSEEK_API_KEY is missing").toBe(true);
    const db = openDb(":memory:");
    const { impl, usages } = recordingFetch();
    const r = await callJson({
      db,
      kind: "capture",
      system: SYSTEM,
      user: "下週三前交微積分作業第三章",
      schema,
      fetchImpl: impl,
    });
    const row = db.select().from(aiUsage).all()[0];
    console.log("text", JSON.stringify({ r, row, usage: usages[0] }));
    expect(r.ok).toBe(true);
    expect(reasoningTokens(usages[0])).toBe(0);
    expect(row?.latencyMs).toBeLessThan(4000);
  });

  it("image call returns valid JSON with no reasoning", async () => {
    expect(hasApiKey(), "DEEPSEEK_API_KEY is missing").toBe(true);
    const db = openDb(":memory:");
    const { impl, usages } = recordingFetch();
    const b64 = readFileSync("eval/capture/real/real-01.png").toString(
      "base64",
    );
    const r = await callJson({
      db,
      kind: "capture",
      system: SYSTEM,
      user: [
        { type: "text", text: "請擷取這張圖片。" },
        {
          type: "image_url",
          image_url: { url: `data:image/png;base64,${b64}` },
        },
      ],
      schema,
      fetchImpl: impl,
    });
    const row = db.select().from(aiUsage).all()[0];
    console.log("image", JSON.stringify({ r, row, usage: usages[0] }));
    expect(r.ok).toBe(true);
    expect(reasoningTokens(usages[0])).toBe(0);
    expect(row?.latencyMs).toBeLessThan(8000);
  });
});
