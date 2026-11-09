// @vitest-environment node
import { readCapped, readCappedBytes } from "./read-capped";

const streamOf = (...parts: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p));
      c.close();
    },
  });

describe("readCapped", () => {
  it("returns an empty string for no body", async () => {
    expect(await readCapped({ body: null }, 10)).toBe("");
  });

  it("joins chunks up to the cap", async () => {
    expect(await readCapped({ body: streamOf("ab", "cd") }, 4)).toBe("abcd");
  });

  it("returns null once the stream passes the cap, even in chunks", async () => {
    expect(await readCapped({ body: streamOf("ab", "cd", "e") }, 4)).toBeNull();
  });

  it("cancels the source when over the cap", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(8));
      },
      cancel() {
        cancelled = true;
      },
    });
    expect(await readCappedBytes({ body }, 20)).toBeNull();
    expect(cancelled).toBe(true);
  });
});
