import { createHash, timingSafeEqual } from "node:crypto";
import { readCappedBytes } from "@/server/http/read-capped";

export type AgentUsage = {
  promptTokens: number | null;
  cacheHitTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  /** null on success; otherwise a short code (`no_credit`, `unavailable`, `http_<status>`, `aborted`). */
  error: string | null;
};

export type LlmDeps = {
  /** This launch's proxy token; with none configured every call is refused. */
  proxyToken?: string;
  apiKey: string;
  upstream: string;
  fetchImpl: typeof fetch;
  logUsage(u: AgentUsage): void;
};

const MAPPED_ERRORS: Record<
  number,
  { code: string; type: string; message: string } | undefined
> = {
  401: {
    code: "bad_key",
    type: "authentication_error",
    message: "DeepSeek 拒絕了 API 金鑰",
  },
  402: {
    code: "no_credit",
    type: "billing_error",
    message: "DeepSeek 帳戶餘額不足",
  },
};
const DEFAULT_UPSTREAM = "https://api.deepseek.com";
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
const MAX_FETCH_RESPONSE_BYTES = 5 * 1024 * 1024;
/** A non-streamed message is parsed for usage only up to this size. */
const MAX_USAGE_JSON_BYTES = 5 * 1024 * 1024;
const STRIPPED_FIELDS = ["dsh_session_log", "dsh_plugin_packages"];
/** The only request headers that reach upstream; auth is always replaced. */
const FORWARDED_HEADERS = [
  "content-type",
  "accept",
  "anthropic-version",
  "anthropic-beta",
];

/**
 * The upstream base. `PLANNER_LLM_UPSTREAM` is for tests and the G0 evaluation; like
 * `PLANNER_FAKE_NOW` it is honoured only outside production or with `PLANNER_EVAL=1`.
 */
export function resolveUpstream(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.PLANNER_LLM_UPSTREAM;
  const allowed = env.NODE_ENV !== "production" || env.PLANNER_EVAL === "1";
  if (!override || !allowed) return DEFAULT_UPSTREAM;
  return override.replace(/\/+$/, "");
}

function errorResponse(
  status: number,
  type: string,
  message: string,
): Response {
  return Response.json(
    { type: "error", error: { type, message } },
    { status, headers: { "cache-control": "no-store" } },
  );
}

const digest = (s: string) => createHash("sha256").update(s).digest();

function tokenMatches(given: string | null, expected: string): boolean {
  if (given === null || given === "") return false;
  return timingSafeEqual(digest(given), digest(expected));
}

function authorized(req: Request, proxyToken: string | undefined): boolean {
  if (!proxyToken) return false;
  const bearer = req.headers.get("authorization")?.match(/^bearer (.+)$/i)?.[1];
  // Both candidates are always compared, so timing does not reveal which header was used.
  const viaKey = tokenMatches(req.headers.get("x-api-key"), proxyToken);
  const viaBearer = tokenMatches(bearer ?? null, proxyToken);
  return viaKey || viaBearer;
}

/** Whether `path` is one of the routes the agent may use; `..` and encoded separators never are. */
function allowedPath(req: Request, path: string[]): boolean {
  const raw = new URL(req.url).pathname.toLowerCase();
  if (/%2e|%2f|%5c|\.\./.test(raw)) return false;
  // Next hands the route decoded segments, so a tab or newline can hide in one (WHATWG URL
  // strips them before resolving dot segments). Only plain id characters pass, never . or ..
  if (path.some((s) => s === "." || s === ".." || !/^[A-Za-z0-9_.-]+$/.test(s)))
    return false;
  const p = path.join("/");
  return (
    p === "anthropic/v1/messages" ||
    p === "anthropic/v1/messages/count_tokens" ||
    p === "v1/files" ||
    p.startsWith("v1/files/") ||
    p === "v1/tools/fetch" ||
    p === "v1/tools/search"
  );
}

/** Parses an IPv6 literal (no brackets) to eight 16-bit groups, or null if malformed. */
function parseIpv6(host: string): number[] | null {
  let text = host;
  const tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (tail) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return null;
    text =
      text.slice(0, tail.index) +
      ((a << 8) | b).toString(16) +
      ":" +
      ((c << 8) | d).toString(16);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const side = (s: string) => (s === "" ? [] : s.split(":"));
  const head = side(halves[0] ?? "");
  const rest = halves.length === 2 ? side(halves[1] ?? "") : [];
  const zeros = 8 - head.length - rest.length;
  if (halves.length === 2 ? zeros < 1 : zeros !== 0) return null;
  const groups = [
    ...head,
    ...Array<string>(Math.max(zeros, 0)).fill("0"),
    ...rest,
  ];
  const nums = groups.map((g) =>
    /^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN,
  );
  return nums.length === 8 && nums.every((n) => !Number.isNaN(n)) ? nums : null;
}

function blockedIpv4([a = 0, b = 0]: number[]): boolean {
  return (
    a === 0 ||
    a >= 224 || // multicast, reserved and broadcast
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/**
 * Whether a URL hostname (as `new URL` normalises it, so decimal, hex and octal IPv4 forms are
 * already dotted) is localhost or a loopback, private, link-local, CGNAT or unique-local literal.
 * Names that merely resolve to such an address are not caught here; the fetch itself runs on
 * DeepSeek's side.
 */
export function isBlockedFetchHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) return blockedIpv4(v4.slice(1).map(Number));
  if (host.startsWith("[") && host.endsWith("]")) {
    const groups = parseIpv6(host.slice(1, -1));
    if (groups === null) return true;
    const g = groups as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (g.every((n) => n === 0)) return true; // ::
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 (site-local)
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    const embedded = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
    const mapped = g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff;
    const compat = g.slice(0, 6).every((n) => n === 0);
    const nat64 =
      g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0);
    const siit =
      g.slice(0, 4).every((n) => n === 0) && g[4] === 0xffff && g[5] === 0;
    const sixToFour = g[0] === 0x2002;
    if (sixToFour) return blockedIpv4([g[1] >> 8, g[1] & 255]);
    return (mapped || compat || nat64 || siit) && blockedIpv4(embedded);
  }
  return false;
}

/** The normalised URL if the fetch tool may read it, else null. */
function allowedFetchUrl(body: unknown): string | null {
  const url = (body as { url?: unknown } | null)?.url;
  if (typeof url !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return isBlockedFetchHost(parsed.hostname) ? null : parsed.href;
}

type TokenUsage = {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  output_tokens?: number;
};

type SseEvent = {
  type?: string;
  message?: { usage?: TokenUsage };
  usage?: TokenUsage;
};

/** Each field's last reported value; an event that lacks a field leaves it as it was. */
type Totals = {
  input: number | null;
  cacheRead: number | null;
  cacheCreate: number | null;
  out: number | null;
};

function absorb(totals: Totals, usage: TokenUsage | undefined): void {
  if (!usage || typeof usage !== "object") return;
  if (typeof usage.input_tokens === "number") totals.input = usage.input_tokens;
  if (typeof usage.cache_read_input_tokens === "number")
    totals.cacheRead = usage.cache_read_input_tokens;
  if (typeof usage.cache_creation_input_tokens === "number")
    totals.cacheCreate = usage.cache_creation_input_tokens;
  if (typeof usage.output_tokens === "number") totals.out = usage.output_tokens;
}

/** Reads usage from one branch of the response and logs it when that branch ends. */
async function trackUsage(
  stream: ReadableStream<Uint8Array>,
  contentType: string,
  status: number,
  started: number,
  deps: LlmDeps,
): Promise<void> {
  const totals: Totals = {
    input: null,
    cacheRead: null,
    cacheCreate: null,
    out: null,
  };
  let error: string | null = status >= 400 ? `http_${status}` : null;
  try {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    if (contentType.includes("text/event-stream")) {
      let pending = "";
      const line = (l: string) => {
        if (!l.startsWith("data:")) return;
        try {
          const data = JSON.parse(l.slice(5)) as SseEvent | null;
          if (data?.type === "message_start")
            absorb(totals, data.message?.usage);
          if (data?.type === "message_delta") absorb(totals, data.usage);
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
          const text = decoder.decode(Buffer.concat(chunks));
          absorb(totals, (JSON.parse(text) as SseEvent | null)?.usage);
        } catch {
          // Not JSON: nothing to read.
        }
      }
    }
  } catch {
    error ??= "aborted";
  }
  try {
    deps.logUsage({
      // DeepSeek reports cache reads separately from input_tokens; the log wants the whole prompt.
      promptTokens:
        totals.input === null
          ? null
          : totals.input + (totals.cacheRead ?? 0) + (totals.cacheCreate ?? 0),
      cacheHitTokens: totals.cacheRead,
      outputTokens: totals.out,
      latencyMs: Math.round(performance.now() - started),
      error,
    });
  } catch (e) {
    // Usage bookkeeping must never break a model call; the row holds no key or content.
    console.error("agent usage log failed", e);
  }
}

function logSafely(deps: LlmDeps, usage: AgentUsage): void {
  try {
    deps.logUsage(usage);
  } catch (e) {
    console.error("agent usage log failed", e);
  }
}

/**
 * Forwards one agent call to the model API, swapping the proxy token for the real key. The
 * agent never sees the key. Bodies and headers are never logged.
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
  if (!deps.apiKey)
    return errorResponse(401, "authentication_error", "尚未設定 API 金鑰");

  const route = path.join("/");
  const upstreamPath = path.map(encodeURIComponent).join("/");
  const isAnthropic = route.startsWith("anthropic/");

  let body: Uint8Array | undefined;
  let json: unknown;
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (Number(req.headers.get("content-length")) > MAX_REQUEST_BYTES)
      return new Response(null, { status: 413 });
    const read = await readCappedBytes(req, MAX_REQUEST_BYTES);
    if (read === null) return new Response(null, { status: 413 });
    body = read;
    if ((req.headers.get("content-type") ?? "").includes("json")) {
      try {
        json = JSON.parse(
          new TextDecoder("utf-8", { ignoreBOM: true }).decode(read),
        );
      } catch {
        json = undefined;
      }
      if (json && typeof json === "object" && !Array.isArray(json)) {
        const obj = json as Record<string, unknown>;
        if (STRIPPED_FIELDS.some((f) => f in obj)) {
          for (const f of STRIPPED_FIELDS) delete obj[f];
          body = new TextEncoder().encode(JSON.stringify(obj));
        }
      }
    }
  }

  if (route === "v1/tools/fetch") {
    const href = allowedFetchUrl(json);
    if (href === null)
      return errorResponse(403, "permission_error", "不允許讀取這個網址");
    // Upstream sees exactly what was validated, whatever duplicate keys or extras came in.
    body = new TextEncoder().encode(JSON.stringify({ url: href }));
  }

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = req.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (isAnthropic) headers.set("x-api-key", deps.apiKey);
  else headers.set("authorization", `Bearer ${deps.apiKey}`);

  let upstream: Response;
  try {
    upstream = await deps.fetchImpl(
      `${deps.upstream}/${upstreamPath}${new URL(req.url).search}`,
      {
        method: req.method,
        headers,
        body: body as BodyInit | undefined,
        signal: req.signal,
      },
    );
  } catch {
    logSafely(deps, {
      promptTokens: null,
      cacheHitTokens: null,
      outputTokens: null,
      latencyMs: Math.round(performance.now() - started),
      error: "unavailable",
    });
    return errorResponse(502, "api_error", "AI 暫時無法回應，請稍後再試");
  }

  // Fixed bodies: nothing from upstream's error is echoed to the agent.
  const mapped = MAPPED_ERRORS[upstream.status];
  if (mapped) {
    await upstream.body?.cancel();
    logSafely(deps, {
      promptTokens: null,
      cacheHitTokens: null,
      outputTokens: null,
      latencyMs: Math.round(performance.now() - started),
      error: mapped.code,
    });
    return errorResponse(upstream.status, mapped.type, mapped.message);
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  const outHeaders = new Headers({ "cache-control": "no-store" });
  if (contentType) outHeaders.set("content-type", contentType);

  if (route === "v1/tools/fetch") {
    const bytes = await readCappedBytes(upstream, MAX_FETCH_RESPONSE_BYTES);
    if (bytes === null) return errorResponse(502, "api_error", "網頁內容過大");
    const nullBody = [101, 204, 205, 304].includes(upstream.status);
    return new Response(nullBody ? null : (bytes as BodyInit), {
      status: upstream.status,
      headers: outHeaders,
    });
  }

  if (route !== "anthropic/v1/messages" || !upstream.body)
    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });

  // The client branch is returned at once; usage is read from the other branch on its own.
  const [client, usageBranch] = upstream.body.tee();
  void trackUsage(usageBranch, contentType, upstream.status, started, deps);
  return new Response(client, { status: upstream.status, headers: outHeaders });
}
