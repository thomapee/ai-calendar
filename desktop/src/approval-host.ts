import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  offersSessionAllow,
  parseApprovalRequest,
  type ApprovalOutcome,
  type ApprovalRequest,
} from "./approval-request";

// Electron-free on purpose: a plain Node script (the Task 6 contract) imports the compiled file.

export const MAX_BODY_BYTES = 64 * 1024;

export type ApprovalHost = {
  url: string;
  token: string;
  stop(): Promise<void>;
};

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function authorized(header: string | undefined, token: string): boolean {
  const match = /^Bearer (.+)$/.exec(header ?? "");
  return match ? timingSafeEqual(digest(match[1]!), digest(token)) : false;
}

function send(res: http.ServerResponse, status: number, body?: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  const payload = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
    connection: "close",
  });
  res.end(payload);
}

export const MAX_PENDING_ASKS = 8;
export const BODY_TIMEOUT_MS = 30_000;

/** Reads the body, counting bytes on the stream; "too-large" over the cap, "timeout" if slow. */
function readBody(
  req: http.IncomingMessage,
  timeoutMs: number,
): Promise<Buffer | "too-large" | "timeout" | "aborted"> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const timer = setTimeout(() => finish("timeout"), timeoutMs);
    const finish = (value: Buffer | "too-large" | "timeout" | "aborted") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    req.on("data", (chunk: Buffer) => {
      if (done) return; // over the cap or timed out: keep draining, keep nothing
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        finish("too-large");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(Buffer.concat(chunks)));
    req.on("error", () => finish("aborted"));
    req.on("close", () => finish("aborted"));
  });
}

export async function startApprovalHost(opts: {
  /** `instance`: the hello's per-launch nonce (PLANNER_GATE_INSTANCE) when it is a short string. */
  onHello(hello: { instance: string | undefined }): void;
  ask(req: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalOutcome>;
  /** Asks allowed to wait or be open at once; more get 503. */
  maxPending?: number;
  bodyTimeoutMs?: number;
}): Promise<ApprovalHost> {
  const token = randomBytes(32).toString("base64url");
  const maxPending = opts.maxPending ?? MAX_PENDING_ASKS;
  const bodyTimeoutMs = opts.bodyTimeoutMs ?? BODY_TIMEOUT_MS;
  let queue: Promise<unknown> = Promise.resolve();
  let pending = 0;

  const handle = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> => {
    if (!authorized(req.headers.authorization, token)) {
      send(res, 401);
      return;
    }
    const route = (req.url ?? "").split("?")[0];
    if (route !== "/approve" && route !== "/hello") {
      send(res, 404);
      return;
    }
    if (req.method !== "POST") {
      send(res, 405);
      return;
    }
    const declared = Number(req.headers["content-length"]);
    const raw =
      declared > MAX_BODY_BYTES
        ? "too-large"
        : await readBody(req, bodyTimeoutMs);
    if (raw === "aborted") return;
    if (raw === "too-large" || raw === "timeout") {
      send(res, raw === "timeout" ? 408 : 413);
      req.resume(); // drain unread bytes; the response already says connection: close
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      send(res, 400);
      return;
    }
    if (route === "/hello") {
      if ((body as { type?: unknown } | null)?.type !== "hello") {
        send(res, 400);
        return;
      }
      const instance = (body as { instance?: unknown }).instance;
      try {
        opts.onHello({
          instance:
            typeof instance === "string" && instance.length <= 128
              ? instance
              : undefined,
        });
      } catch {
        send(res, 500);
        return;
      }
      send(res, 200, { ok: true });
      return;
    }
    const request = parseApprovalRequest(body);
    if (!request) {
      send(res, 400);
      return;
    }
    if (pending >= maxPending) {
      send(res, 503);
      return;
    }
    // A caller that hangs up before the reply leaves nothing to answer: skip its turn, or
    // close its open dialog through the signal.
    const hangup = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) hangup.abort();
    });
    pending += 1;
    // Serialise: one dialog at a time.
    const turn = queue.then(async (): Promise<ApprovalOutcome | null> => {
      if (hangup.signal.aborted) return null;
      const outcome = await opts.ask(request, hangup.signal);
      if (hangup.signal.aborted) return null;
      return outcome === "allow-session" && !offersSessionAllow(request)
        ? "rejected"
        : outcome;
    });
    queue = turn.catch(() => undefined);
    try {
      const outcome = await turn;
      if (outcome !== null) send(res, 200, { outcome });
    } catch {
      send(res, 500);
    } finally {
      pending -= 1;
    }
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => send(res, 500));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
