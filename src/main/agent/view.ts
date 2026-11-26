import type {
  SessionEntry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { readFile, stat } from "node:fs/promises";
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
import { isBadKey, readProviderError } from "./provider-error";

type Manager = Pick<
  SessionManager,
  "getBranch" | "getChildren" | "getEntries" | "getEntry" | "getTree"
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

/** The text parts of a message's content, joined. */
export function textOf(
  content: string | readonly { type: string; text?: unknown }[] | undefined,
): string {
  if (typeof content === "string") return content;
  return (content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => str(c.text))
    .join("");
}

/** A provider error in words a student can act on, chosen by its status (see `provider-error.ts`). */
export function friendlyError(raw: string | undefined): string {
  const text = raw ?? "";
  const e = readProviderError(text);
  if (isBadKey(e)) return "API 金鑰無效，請到設定檢查";
  if (e.status === 403 || e.googleStatus === "PERMISSION_DENIED")
    return "這個金鑰沒有使用這項功能的權限，請到設定檢查";
  if (e.status === 429 || e.googleStatus === "RESOURCE_EXHAUSTED")
    return "用量已達上限，請稍後再試";
  // A failure before any answer has no status; Node names the network error in the text.
  if (
    e.status === null &&
    /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(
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

/**
 * The message a user message's versions hang from: its nearest ancestor that is a message, past
 * every entry that is not one (a model or thinking change Pi wrote before it, a usage entry, and
 * anything else), or null at the root. Versions of an edited message share it.
 */
function versionParent(manager: Manager, entry: SessionEntry): string | null {
  let id = entry.parentId;
  while (id) {
    const parent = manager.getEntry(id);
    if (!parent) return null;
    if (parent.type === "message") return parent.id;
    id = parent.parentId;
  }
  return null;
}

/** The user messages of the file grouped by their version parent, each group oldest first. */
function versionGroups(manager: Manager): Map<string | null, SessionEntry[]> {
  const groups = new Map<string | null, SessionEntry[]>();
  for (const e of manager.getEntries()) {
    if (messageOf(e)?.role !== "user") continue;
    const key = versionParent(manager, e);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return groups;
}

/** Entries in the order they were written to the file (timestamps can tie). */
function fileOrder(manager: Manager): Map<string, number> {
  return new Map(manager.getEntries().map((e, i) => [e.id, i]));
}

/** What is known of an attached file from the disk and the message's inline images. */
export type AttachmentState = { missing: boolean; thumbnail?: string };
export type AttachmentLookup = (
  entryId: string,
  file: string,
) => AttachmentState | undefined;

/** The user messages of the current branch, with the files and inline images they carry. */
function userMessages(manager: Manager) {
  const found: { entryId: string; files: string[]; inline: string[] }[] = [];
  for (const e of manager.getBranch()) {
    const m = messageOf(e);
    if (m?.role !== "user") continue;
    const parts = Array.isArray(m.content) ? m.content : [];
    found.push({
      entryId: e.id,
      files: splitContext(textOf(m.content)).attachments,
      inline: parts.filter((c) => c.type === "image").map((c) => str(c.data)),
    });
  }
  return found;
}

/**
 * What the disk says about attached files, found out in the background and kept for each
 * message and file: whether the file is still there and a preview of an image (`make` turns image
 * bytes into a data URL about 96 px high, or null when they are not an image). The preview comes
 * from the already resized inline image the message was sent with when that can be matched to
 * the file (as many inline images as image files, in order), else from the file itself.
 */
export function createAttachmentCache(
  make: (bytes: Uint8Array) => string | null,
) {
  const states = new Map<string, AttachmentState>();
  const key = (entryId: string, file: string) => `${entryId}|${file}`;

  async function look(file: string, inline: string | undefined) {
    const info = await stat(file).catch(() => null);
    const missing = !info?.isFile();
    let url: string | null = null;
    try {
      if (inline !== undefined) url = make(Buffer.from(inline, "base64"));
      else if (
        imageMime(file) &&
        info?.isFile() &&
        info.size <= MAX_IMAGE_BYTES
      )
        url = make(await readFile(file));
    } catch {
      url = null;
    }
    return { missing, ...(url ? { thumbnail: url } : {}) };
  }

  return {
    lookup: ((entryId, file) =>
      states.get(key(entryId, file))) as AttachmentLookup,
    /** Forgets everything, so files that could not be read are tried again. */
    reset: () => states.clear(),
    /** Looks up what is not known yet on the branch; true when it learned something. */
    async resolve(manager: Manager): Promise<boolean> {
      let learned = false;
      for (const { entryId, files, inline } of userMessages(manager)) {
        const images = files.filter((f) => imageMime(f));
        const matched = images.length > 0 && images.length === inline.length;
        for (const file of files) {
          if (states.has(key(entryId, file))) continue;
          const at = matched ? images.indexOf(file) : -1;
          states.set(key(entryId, file), await look(file, inline[at]));
          learned = true;
        }
      }
      return learned;
    },
  };
}

function attachmentViews(
  entryId: string,
  files: readonly string[],
  lookup: AttachmentLookup | undefined,
): AttachmentView[] {
  return files.map((file) => {
    const state = lookup?.(entryId, file);
    return {
      path: file,
      name: path.basename(file),
      isImage: imageMime(file) !== null,
      missing: state?.missing ?? false,
      ...(state?.thumbnail ? { thumbnail: state.thumbnail } : {}),
    };
  });
}

/**
 * The current branch as the panel shows it: each user message, then one assistant item
 * merging the replies and tool steps until the next user message.
 */
export function buildItems(
  manager: Manager,
  {
    running,
    attachments: lookup,
    restorable,
  }: {
    running: boolean;
    attachments?: AttachmentLookup;
    /** The user entries whose turn has files 還原檔案 can put back. */
    restorable?: ReadonlySet<string>;
  },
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
  const groups = versionGroups(manager);
  for (const e of branch) {
    const m = messageOf(e);
    if (!m) continue;
    if (m.role === "user") {
      closeReply();
      const sibs = groups.get(versionParent(manager, e)) ?? [e];
      const index = sibs.findIndex((s) => s.id === e.id);
      const { text, attachments } = splitContext(textOf(m.content));
      items.push({
        role: "user",
        id: e.id,
        text,
        attachments: attachmentViews(e.id, attachments, lookup),
        branch:
          sibs.length > 1
            ? { index, count: sibs.length, ids: sibs.map((s) => s.id) }
            : null,
        canRestoreFiles: restorable?.has(e.id) ?? false,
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

/**
 * The newest message at the end of any path under `entryId`. Paths go through entries that are
 * not messages (usage, model changes), and one that ends in such an entry counts at its time but
 * is answered with the last message before it.
 */
export function latestLeaf(manager: Manager, entryId: string): string {
  const order = fileOrder(manager);
  let best = { rank: order.get(entryId) ?? -1, message: entryId };
  const stack = [{ id: entryId, message: entryId }];
  while (stack.length) {
    const { id, message } = stack.pop()!;
    const children = manager.getChildren(id);
    if (children.length === 0) {
      const rank = order.get(id) ?? -1;
      if (rank > best.rank) best = { rank, message };
    } else
      for (const c of children)
        stack.push({
          id: c.id,
          message: c.type === "message" ? c.id : message,
        });
  }
  return best.message;
}

/**
 * Money spent on the conversation, all branches: every assistant reply, the usage entries for
 * calls made beside the replies (older conversations' model sorting and file summaries), and the
 * summaries Pi writes when it compacts a long conversation.
 */
export function costOf(manager: Manager): number {
  let total = 0;
  for (const e of manager.getEntries()) {
    const m = messageOf(e);
    if (m?.role === "assistant") total += m.usage?.cost?.total ?? 0;
    else if (e.type === "usage") total += e.usage.cost.total;
    else if (e.type === "compaction" || e.type === "branch_summary")
      total += e.usage?.cost.total ?? 0;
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
