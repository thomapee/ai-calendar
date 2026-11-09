import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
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

/** Reads the body, counting bytes on the stream; null when it goes over the cap. */
function readBody(req: http.IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: Buffer | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on("data", (chunk: Buffer) => {
      if (done) return; // over the cap: keep draining, keep nothing
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(Buffer.concat(chunks)));
    req.on("error", () => finish(null));
    req.on("close", () => finish(null));
  });
}

export async function startApprovalHost(opts: {
  onHello(): void;
  ask(req: ApprovalRequest): Promise<ApprovalOutcome>;
}): Promise<ApprovalHost> {
  const token = randomBytes(32).toString("base64url");
  let queue: Promise<unknown> = Promise.resolve();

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
    const raw = declared > MAX_BODY_BYTES ? null : await readBody(req);
    if (raw === null) {
      send(res, 413);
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
      opts.onHello();
      send(res, 200, { ok: true });
      return;
    }
    const request = parseApprovalRequest(body);
    if (!request) {
      send(res, 400);
      return;
    }
    // Serialise: one dialog at a time. A caller that hung up while waiting is skipped.
    const turn = queue.then(async (): Promise<ApprovalOutcome | null> => {
      if (res.destroyed || res.socket?.destroyed) return null;
      const outcome = await opts.ask(request);
      return outcome === "allow-session" && request.kind !== "ask"
        ? "rejected"
        : outcome;
    });
    queue = turn.catch(() => undefined);
    try {
      const outcome = await turn;
      if (outcome !== null) send(res, 200, { outcome });
    } catch {
      send(res, 500);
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
