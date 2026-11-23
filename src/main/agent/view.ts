import type {
  SessionEntry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  APP_TOOL_LABELS,
  type AssistantPart,
  type AssistantView,
  type AttachmentView,
  type ChatItem,
  type Grounding,
  type ToolStepView,
} from "../../shared/agent";
import { imageMime, MAX_IMAGE_BYTES } from "../../shared/attachments";
import { splitContext } from "./context";

type Manager = Pick<
  SessionManager,
  "getBranch" | "getChildren" | "getEntries" | "getTree"
>;

type Content = { type: string; [k: string]: unknown };
type Msg = {
  role: string;
  content?: string | Content[];
  stopReason?: string;
  errorMessage?: string;
  /** Set by the Google tools extension: what the reply's search found. */
  grounding?: Grounding;
  /** Set by the extension on the reply that followed a retry without search: a quiet line. */
  notice?: string;
  /** Set by the extension on a failed message it made Pi retry: the error to show if no retry follows. */
  originalError?: string;
  toolCallId?: string;
  isError?: boolean;
  usage?: { cost?: { total?: number } };
};
type ToolResult = { content?: Content[]; isError?: boolean };

const OUTPUT_LIMIT = 4000;
const CHANGE_LIMIT = 20000;

const messageOf = (e: SessionEntry | undefined): Msg | null =>
  e?.type === "message" ? (e.message as Msg) : null;

const str = (v: unknown): string => (typeof v === "string" ? v : "");

const cut = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n)}\n…（以下省略）` : s;

function textOf(content: Msg["content"]): string {
  if (typeof content === "string") return content;
  return (content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => str(c.text))
    .join("");
}

/** A provider error in words a student can act on. */
export function friendlyError(raw: string | undefined): string {
  const text = raw ?? "";
  if (/\b(401|403)\b|api[ _-]?key|unauthori[sz]ed|permission/i.test(text))
    return "API 金鑰無效，請到設定檢查";
  if (/\b429\b|quota|rate limit|resource.?exhausted/i.test(text))
    return "用量已達上限，請稍後再試";
  if (
    /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(
      text,
    )
  )
    return "連不上 AI 服務，請檢查網路";
  return text ? `AI 發生錯誤：${text}` : "AI 發生錯誤";
}

function toolStep(
  call: Content,
  result: ToolResult | undefined,
  running: boolean,
): ToolStepView {
  const tool = str(call.name);
  const args = (call.arguments ?? {}) as Record<string, unknown>;
  const isAppTool = tool in APP_TOOL_LABELS;
  const summary = isAppTool
    ? result
      ? (textOf(result.content).split(/\r?\n/)[0] ?? "")
      : str(args.title)
    : tool === "powershell" || tool === "bash"
      ? str(args.command)
      : tool === "grep" || tool === "find"
        ? str(args.pattern)
        : str(args.path) || (tool === "ls" ? "." : "");
  let change: ToolStepView["change"] = null;
  if (tool === "edit" && Array.isArray(args.edits)) {
    const edits = args.edits as { oldText?: unknown; newText?: unknown }[];
    change = {
      path: str(args.path),
      before: cut(edits.map((e) => str(e.oldText)).join("\n…\n"), CHANGE_LIMIT),
      after: cut(edits.map((e) => str(e.newText)).join("\n…\n"), CHANGE_LIMIT),
    };
  } else if (tool === "write") {
    change = {
      path: str(args.path),
      before: "",
      after: cut(str(args.content), CHANGE_LIMIT),
    };
  }
  const status: ToolStepView["status"] = result
    ? result.isError
      ? "error"
      : "done"
    : running
      ? "running"
      : "error";
  const output = result
    ? cut(textOf(result.content), OUTPUT_LIMIT)
    : running
      ? ""
      : "已停止";
  return { id: str(call.id), tool, summary, status, output, change };
}

function partsOf(
  message: Msg,
  results: ReadonlyMap<string, ToolResult>,
  running: boolean,
): AssistantPart[] {
  const parts: AssistantPart[] = [];
  for (const c of Array.isArray(message.content) ? message.content : []) {
    if (c.type === "text" && str(c.text))
      parts.push({ type: "text", text: str(c.text) });
    else if (c.type === "thinking" && str(c.thinking))
      parts.push({ type: "thinking", text: str(c.thinking) });
    else if (c.type === "toolCall")
      parts.push({
        type: "tool",
        step: toolStep(c, results.get(str(c.id)), running),
      });
  }
  if (message.notice) parts.push({ type: "notice", text: message.notice });
  return parts;
}

/** The error line for a message; a message the extension had retried shows the error that started it. */
function errorOf(m: Msg): string | null {
  return m.stopReason === "error"
    ? friendlyError(m.originalError ?? m.errorMessage)
    : null;
}

/** One reply's sources and suggestions, merged: each link once, the last suggestions strip. */
function sourcesPart(messages: Msg[]): AssistantPart | null {
  const sources = new Map<string, { title: string; uri: string }>();
  let suggestionsHtml = "";
  for (const g of messages.map((m) => m.grounding)) {
    for (const s of g?.sources ?? [])
      if (!sources.has(s.uri)) sources.set(s.uri, s);
    if (g?.suggestionsHtml) suggestionsHtml = g.suggestionsHtml;
  }
  if (!sources.size && !suggestionsHtml) return null;
  return {
    type: "sources",
    sources: [...sources.values()],
    ...(suggestionsHtml ? { suggestionsHtml } : {}),
  };
}

/** A reply still being written, from Pi's partial message. */
export function assistantView(
  id: string,
  message: unknown,
  results: ReadonlyMap<string, ToolResult> = new Map(),
): AssistantView {
  const m = message as Msg;
  return {
    id,
    parts: partsOf(m, results, true),
    error: errorOf(m),
    stopped: m.stopReason === "aborted",
  };
}

function siblings(manager: Manager, entry: SessionEntry): SessionEntry[] {
  const all = entry.parentId
    ? manager.getChildren(entry.parentId)
    : manager.getTree().map((n) => n.entry);
  const order = fileOrder(manager);
  return all
    .filter((e) => messageOf(e)?.role === "user")
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** Entries in the order they were written to the file (timestamps can tie). */
function fileOrder(manager: Manager): Map<string, number> {
  return new Map(manager.getEntries().map((e, i) => [e.id, i]));
}

/** The preview of an attached image for a message: a data URL, or null when there is none. */
export type Thumbnailer = (entryId: string, file: string) => string | null;

/**
 * Previews of attached images, made by `make` from the file's bytes (a data URL about 96 px
 * high, or null when they are not an image) and kept for each message and file.
 */
export function createThumbnails(
  make: (bytes: Uint8Array) => string | null,
): Thumbnailer {
  const made = new Map<string, string | null>();
  return (entryId, file) => {
    const key = `${entryId}|${file}`;
    let url = made.get(key);
    if (url === undefined) {
      try {
        url =
          statSync(file).size > MAX_IMAGE_BYTES
            ? null
            : make(readFileSync(file));
      } catch {
        url = null;
      }
      made.set(key, url);
    }
    return url;
  };
}

function fileThere(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function attachmentViews(
  entryId: string,
  files: readonly string[],
  thumbnail: Thumbnailer | undefined,
): AttachmentView[] {
  return files.map((file) => {
    const isImage = imageMime(file) !== null;
    const missing = !fileThere(file);
    const url = isImage && !missing ? thumbnail?.(entryId, file) : null;
    return {
      path: file,
      name: path.basename(file),
      isImage,
      missing,
      ...(url ? { thumbnail: url } : {}),
    };
  });
}

/**
 * The current branch as the panel shows it: each user message, then one assistant item
 * merging the replies and tool steps until the next user message.
 */
export function buildItems(
  manager: Manager,
  { running, thumbnail }: { running: boolean; thumbnail?: Thumbnailer },
): ChatItem[] {
  const branch = manager.getBranch();
  const results = new Map<string, ToolResult>();
  for (const e of branch) {
    const m = messageOf(e);
    if (m?.role === "toolResult" && m.toolCallId)
      results.set(m.toolCallId, {
        content: m.content as Content[],
        isError: m.isError,
      });
  }
  const items: ChatItem[] = [];
  /** The assistant messages of the reply being built, for its one sources part. */
  let reply: Msg[] = [];
  const closeReply = () => {
    const last = items.at(-1);
    const sources = sourcesPart(reply);
    if (last?.role === "assistant" && sources) last.parts.push(sources);
    reply = [];
  };
  for (const e of branch) {
    const m = messageOf(e);
    if (!m) continue;
    if (m.role === "user") {
      closeReply();
      const sibs = siblings(manager, e);
      const index = sibs.findIndex((s) => s.id === e.id);
      const { text, attachments } = splitContext(textOf(m.content));
      items.push({
        role: "user",
        id: e.id,
        text,
        attachments: attachmentViews(e.id, attachments, thumbnail),
        branch:
          sibs.length > 1
            ? { index, count: sibs.length, ids: sibs.map((s) => s.id) }
            : null,
      });
    } else if (m.role === "assistant") {
      const last = items.at(-1);
      const parts = partsOf(m, results, running);
      const error = errorOf(m);
      const stopped = m.stopReason === "aborted";
      reply.push(m);
      if (last?.role === "assistant") {
        last.parts.push(...parts);
        // A later message means the run went on, so an earlier error was retried.
        last.error = error;
        last.stopped ||= stopped;
      } else items.push({ role: "assistant", id: e.id, parts, error, stopped });
    }
  }
  closeReply();
  return items;
}

/** The newest entry at the end of any path under `entryId`. */
export function latestLeaf(manager: Manager, entryId: string): string {
  const order = fileOrder(manager);
  let best = entryId;
  const stack = [entryId];
  while (stack.length) {
    const id = stack.pop()!;
    const children = manager.getChildren(id);
    if (children.length === 0) {
      if ((order.get(id) ?? -1) > (order.get(best) ?? -1)) best = id;
    } else stack.push(...children.map((c) => c.id));
  }
  return best;
}

/** Money spent on the conversation: every assistant reply in the file, all branches. */
export function costOf(manager: Manager): number {
  let total = 0;
  for (const e of manager.getEntries()) {
    const m = messageOf(e);
    if (m?.role === "assistant") total += m.usage?.cost?.total ?? 0;
  }
  return total;
}

/** A conversation's title: its first line (else the first attached file), at most 30 characters. */
export function titleOf(message: string): string {
  const { text, attachments } = splitContext(message);
  const line =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? (attachments[0] ? path.basename(attachments[0]) : "");
  if (!line) return "新對話";
  return line.length > 30 ? `${line.slice(0, 30)}…` : line;
}
