import { createHash, timingSafeEqual } from "node:crypto";
import { classifyGeminiError } from "@/server/ai/gemini-errors";
import { readCappedBytes } from "@/server/http/read-capped";

export type AgentUsage = {
  promptTokens: number | null;
  cacheHitTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  /** null on success; otherwise a short code (`bad_key`, `no_credit`, `no_key`, `unavailable`, `http_<status>`, `aborted`). */
  error: string | null;
};

/** The only models the agent may call. */
export const AGENT_MODELS = ["gemini-4-hydrogen"] as const;

/**
 * Messages of the 400 bodies the proxy answers instead of Google's errors: Gemini CLI does not
 * retry a 400 and shows its message, which desktop/src/gemini/conversation.ts maps to copy.
 */
export const AGENT_ERROR_MARKERS = {
  bad_key: "PLANNER_BAD_KEY",
  no_credit: "PLANNER_NO_CREDIT",
  no_key: "PLANNER_NO_KEY",
} as const;
/** Google kept answering 503: the student gets 重試 at once instead of minutes of retries. */
export const UNAVAILABLE_MARKER = "PLANNER_UNAVAILABLE";

const BREAKER_LIMIT = 3;
const BREAKER_WINDOW_MS = 60_000;
const BREAKER_OPEN_MS = 30_000;

/** Counts upstream 503s; three within 60 s open it for 30 s. */
export class UpstreamBreaker {
  private failures: number[] = [];
  private openUntil = 0;

  constructor(private readonly now: () => number = Date.now) {}

  isOpen(): boolean {
    return this.now() < this.openUntil;
  }

  record503(): void {
    const t = this.now();
    this.failures = [
      ...this.failures.filter((f) => t - f < BREAKER_WINDOW_MS),
      t,
    ];
    if (this.failures.length >= BREAKER_LIMIT) {
      this.openUntil = t + BREAKER_OPEN_MS;
      this.failures = [];
    }
  }
}

export type LlmDeps = {
  /** This launch's proxy token; with none configured every call is refused. */
  proxyToken?: string;
  apiKey: string;
  upstream: string;
  fetchImpl: typeof fetch;
  logUsage(u: AgentUsage): void;
  breaker: UpstreamBreaker;
};

const DEFAULT_UPSTREAM = "https://generativelanguage.googleapis.com";
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
/** A non-streamed answer is parsed for usage only up to this size. */
const MAX_USAGE_JSON_BYTES = 5 * 1024 * 1024;
/** Only this much of an upstream error is read, to classify it. */
const MAX_ERROR_BYTES = 4 * 1024;
/** The only request headers that reach upstream; the key is always replaced. */
const FORWARDED_HEADERS = ["content-type", "accept"];
const LAST_SEGMENT =
  /^gemini-4-hydrogen:(streamGenerateContent|generateContent|countTokens)$/;

/**
 * The upstream base. `PLANNER_LLM_UPSTREAM` is for tests and the agent evaluation; like
 * `PLANNER_FAKE_NOW` it is honoured only outside production or with `PLANNER_EVAL=1`.
 */
export function resolveUpstream(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PLANNER_LLM_UPSTREAM;
  const allowed = env.NODE_ENV !== "production" || env.PLANNER_EVAL === "1";
  if (!override || !allowed) return DEFAULT_UPSTREAM;
  return override.replace(/\/+$/, "");
}

/** A Gemini-shaped error body with one of our markers, which Gemini CLI does not retry. */
function markerResponse(message: string): Response {
  return Response.json(
    { error: { code: 400, message, status: "INVALID_ARGUMENT" } },
    { status: 400, headers: { "cache-control": "no-store" } },
  );
}

const digest = (s: string) => createHash("sha256").update(s).digest();

function tokenMatches(given: string | null, expected: string): boolean {
  if (given === null || given === "") return false;
  return timingSafeEqual(digest(given), digest(expected));
}

/** The token only as `x-goog-api-key`; a `?key=` query is refused even when it matches. */
function authorized(req: Request, proxyToken: string | undefined): boolean {
  if (!proxyToken) return false;
  if (new URL(req.url).searchParams.has("key")) return false;
  return tokenMatches(req.headers.get("x-goog-api-key"), proxyToken);
}

/** `v1beta/models/gemini-4-hydrogen:<method>` only; `..` and encoded separators never. */
function allowedPath(req: Request, path: string[]): boolean {
  const raw = new URL(req.url).pathname.toLowerCase();
  if (/%2e|%2f|%5c|\.\./.test(raw)) return false;
  return (
    path.length === 3 &&
    path[0] === "v1beta" &&
    path[1] === "models" &&
    LAST_SEGMENT.test(path[2] ?? "")
  );
}

type UsageMetadata = {
  promptTokenCount?: unknown;
  toolUsePromptTokenCount?: unknown;
  cachedContentTokenCount?: unknown;
  candidatesTokenCount?: unknown;
  thoughtsTokenCount?: unknown;
};

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const sum = (a: unknown, b: unknown): number | null => {
  const x = num(a);
  const y = num(b);
  return x === null && y === null ? null : (x ?? 0) + (y ?? 0);
};

/** Reads the last usageMetadata from one branch of the response and logs it at its end. */
async function trackUsage(
  stream: ReadableStream<Uint8Array>,
  contentType: string,
  started: number,
  deps: LlmDeps,
): Promise<void> {
  let usage: UsageMetadata | null = null;
  let error: string | null = null;
  const take = (data: unknown) => {
    const u = (data as { usageMetadata?: unknown } | null)?.usageMetadata;
    if (u && typeof u === "object") usage = u;
  };
  try {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    if (contentType.includes("text/event-stream")) {
      let pending = "";
      const line = (l: string) => {
        if (!l.startsWith("data:")) return;
        try {
          take(JSON.parse(l.slice(5)));
        } catch {
          // A malformed event costs only its usage numbers.
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        lines.forEach(line);
      }
      line(pending + decoder.decode());
    } else {
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size <= MAX_USAGE_JSON_BYTES) chunks.push(value);
      }
      if (size <= MAX_USAGE_JSON_BYTES) {
        try {
          take(JSON.parse(decoder.decode(Buffer.concat(chunks))));
        } catch {
          // Not JSON: nothing to read.
        }
      }
    }
  } catch {
    error = "aborted";
  }
  const u: UsageMetadata = usage ?? {};
  logSafely(deps, {
    promptTokens: sum(u.promptTokenCount, u.toolUsePromptTokenCount),
    cacheHitTokens: num(u.cachedContentTokenCount),
    outputTokens: sum(u.candidatesTokenCount, u.thoughtsTokenCount),
    latencyMs: Math.round(performance.now() - started),
    error,
  });
}

function logSafely(deps: LlmDeps, usage: AgentUsage): void {
  try {
    deps.logUsage(usage);
  } catch (e) {
    // Usage bookkeeping must never break a model call; the row holds no key or content.
    console.error("agent usage log failed", e);
  }
}

function logError(deps: LlmDeps, started: number, error: string): void {
  logSafely(deps, {
    promptTokens: null,
    cacheHitTokens: null,
    outputTokens: null,
    latencyMs: Math.round(performance.now() - started),
    error,
  });
}

/** The first `max` bytes of a body as text; the rest is cancelled. */
async function readHead(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await reader.cancel();
  } catch {
    // keep what arrived
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, max));
}

/**
 * Forwards one Gemini CLI model call to the Gemini API, swapping the proxy token for the real
 * key. The agent never sees the key. Bodies and headers are never logged.
 */
export async function forwardLlm(
  req: Request,
  path: string[],
  deps: LlmDeps,
): Promise<Response> {
  const started = performance.now();
  if (!authorized(req, deps.proxyToken))
    return new Response(null, { status: 403 });
  if (!allowedPath(req, path)) return new Response(null, { status: 404 });
  if (!deps.apiKey) {
    logError(deps, started, "no_key");
    return markerResponse(AGENT_ERROR_MARKERS.no_key);
  }
  if (deps.breaker.isOpen()) {
    logError(deps, started, "unavailable");
    return markerResponse(UNAVAILABLE_MARKER);
  }

  let body: Uint8Array | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (Number(req.headers.get("content-length")) > MAX_REQUEST_BYTES)
      return new Response(null, { status: 413 });
    const read = await readCappedBytes(req, MAX_REQUEST_BYTES);
    if (read === null) return new Response(null, { status: 413 });
    body = read;
  }

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = req.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set("x-goog-api-key", deps.apiKey);
  const sse = new URL(req.url).searchParams.get("alt") === "sse";
  // The path was checked segment by segment above.
  const target = `${deps.upstream}/v1beta/models/${path[2]}${sse ? "?alt=sse" : ""}`;

  let upstream: Response;
  try {
    upstream = await deps.fetchImpl(target, {
      method: req.method,
      headers,
      body: body as BodyInit | undefined,
      signal: req.signal,
    });
  } catch {
    logError(deps, started, "unavailable");
    return Response.json(
      {
        error: {
          code: 502,
          message: "upstream unreachable",
          status: "UNAVAILABLE",
        },
      },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  const outHeaders = new Headers({ "cache-control": "no-store" });
  if (contentType) outHeaders.set("content-type", contentType);

  if (upstream.status >= 400) {
    const text = await readHead(upstream, MAX_ERROR_BYTES);
    const { code } = classifyGeminiError(upstream.status, text, false);
    if (code === "bad_key" || code === "no_credit") {
      logError(deps, started, code);
      return markerResponse(AGENT_ERROR_MARKERS[code]);
    }
    if (upstream.status === 503) deps.breaker.record503();
    logError(deps, started, `http_${upstream.status}`);
    // Google's own error (at most 4 KB): Gemini CLI reads its retry hints.
    return new Response(text, { status: upstream.status, headers: outHeaders });
  }

  if (!upstream.body || path[2]?.endsWith(":countTokens"))
    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });

  // The client branch is returned at once; usage is read from the other branch on its own.
  const [client, usageBranch] = upstream.body.tee();
  void trackUsage(usageBranch, contentType, started, deps);
  return new Response(client, { status: upstream.status, headers: outHeaders });
}
