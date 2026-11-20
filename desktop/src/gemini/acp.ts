import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

/** A line longer than this is dropped whole (Gemini CLI never sends one that large). */
export const MAX_LINE_BYTES = 4 * 1024 * 1024;

/** A JSON-RPC error, from the agent's reply or for the agent's request. */
export class AcpError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "AcpError";
  }
}

/** What a handler throws for a method the client does not implement. */
export function methodNotFound(method: string): AcpError {
  return new AcpError(-32601, `client does not implement ${method}`);
}

export type AcpHandlers = {
  /** An agent → client request; a rejection with an AcpError keeps its code. */
  onRequest(method: string, params: unknown): Promise<unknown>;
  onNotification(method: string, params: unknown): void;
};

type Pending = {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout> | null;
};

type Incoming = {
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: { code?: unknown; message?: unknown; data?: unknown };
};

/**
 * The client end of ACP (Agent Client Protocol): newline-delimited JSON-RPC 2.0 over the
 * agent's stdio. Lines that are not JSON (Gemini CLI prints a few) are skipped.
 */
export class AcpConnection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closedReason: string | null = null;
  private buffer = "";
  /** Dropping the rest of an oversized line until its newline. */
  private skipping = false;

  constructor(
    private readonly io: { stdin: Writable; stdout: Readable },
    private readonly handlers: AcpHandlers,
  ) {
    const decoder = new StringDecoder("utf8");
    io.stdout.on("data", (chunk: Buffer | string) =>
      this.onData(typeof chunk === "string" ? chunk : decoder.write(chunk)),
    );
    io.stdout.on("end", () => this.close("agent connection closed"));
    io.stdout.on("close", () => this.close("agent connection closed"));
    // A write after the child died must not crash the main process.
    io.stdin.on("error", () => this.close("agent connection closed"));
  }

  request<T = unknown>(
    method: string,
    params: unknown,
    timeoutMs?: number,
  ): Promise<T> {
    if (this.closedReason !== null)
      return Promise.reject(new Error(this.closedReason));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = {
        resolve: (v) => resolve(v as T),
        reject,
        timer: null,
      };
      if (timeoutMs !== undefined) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, timeoutMs);
      }
      this.pending.set(id, entry);
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (this.closedReason === null)
      this.write({ jsonrpc: "2.0", method, params });
  }

  /** Rejects every pending request with `reason`; later requests fail at once. */
  close(reason: string): void {
    if (this.closedReason !== null) return;
    this.closedReason = reason;
    for (const p of this.pending.values()) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private write(msg: unknown): void {
    try {
      this.io.stdin.write(JSON.stringify(msg) + "\n");
    } catch {
      this.close("agent connection closed");
    }
  }

  private onData(text: string): void {
    let rest = text;
    for (;;) {
      const nl = rest.indexOf("\n");
      if (nl < 0) break;
      const line = this.buffer + rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      this.buffer = "";
      if (this.skipping) {
        this.skipping = false;
        continue;
      }
      if (Buffer.byteLength(line) <= MAX_LINE_BYTES)
        this.onLine(line.replace(/\r$/, ""));
    }
    if (this.skipping) return;
    this.buffer += rest;
    if (Buffer.byteLength(this.buffer) > MAX_LINE_BYTES) {
      this.buffer = "";
      this.skipping = true;
    }
  }

  private onLine(line: string): void {
    if (!line.trim()) return;
    let msg: Incoming;
    try {
      msg = JSON.parse(line) as Incoming;
    } catch {
      return;
    }
    if (typeof msg !== "object" || msg === null) return;
    const hasId = typeof msg.id === "number" || typeof msg.id === "string";
    if (typeof msg.method === "string") {
      if (hasId)
        void this.answer(msg.id as number | string, msg.method, msg.params);
      else this.handlers.onNotification(msg.method, msg.params);
      return;
    }
    if (typeof msg.id !== "number") return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (p.timer) clearTimeout(p.timer);
    if (msg.error) {
      p.reject(
        new AcpError(
          typeof msg.error.code === "number" ? msg.error.code : -32603,
          typeof msg.error.message === "string" ? msg.error.message : "",
          msg.error.data,
        ),
      );
    } else p.resolve(msg.result);
  }

  private async answer(
    id: number | string,
    method: string,
    params: unknown,
  ): Promise<void> {
    try {
      const result = await this.handlers.onRequest(method, params);
      this.write({ jsonrpc: "2.0", id, result: result ?? null });
    } catch (error) {
      // Only our own AcpErrors carry a message out; anything else stays in the client.
      const e =
        error instanceof AcpError
          ? { code: error.code, message: error.message }
          : { code: -32603, message: "internal error" };
      this.write({ jsonrpc: "2.0", id, error: e });
    }
  }
}
