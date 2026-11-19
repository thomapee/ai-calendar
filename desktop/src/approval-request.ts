/** Pure parsing and dialog text for the approval host. No Electron import: unit-tested on its own. */

export type ApprovalKind = "ask" | "ask-no-session" | "escalation";
export type ApprovalOutcome = "allowed-once" | "allow-session" | "rejected";

export type ApprovalRequest = {
  sessionId: string;
  toolName: string;
  callId: string;
  args: Record<string, unknown>;
  truncated: boolean;
  kind: ApprovalKind;
  protected: boolean;
  /** A write to a file dsh loads as instructions or skills (planner-gate `loadsAsInstructions`). */
  instructions: boolean;
};

/** Longest string the dialog shows; the plugin already cuts at 8 KB, so this is a backstop. */
export const MAX_DISPLAY_CHARS = 10_000;
const MAX_ID_CHARS = 200;
const KINDS: readonly string[] = ["ask", "ask-no-session", "escalation"];
const FILE_TOOLS = new Set(["write", "edit", "apply_patch"]);

function shortString(value: unknown): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_ID_CHARS
    ? value
    : null;
}

/** Validates an `/approve` body. Returns null for anything that is not a well-formed request. */
export function parseApprovalRequest(body: unknown): ApprovalRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return null;
  const b = body as Record<string, unknown>;
  const sessionId = shortString(b.sessionId);
  const toolName = shortString(b.toolName);
  const callId = shortString(b.callId);
  if (!sessionId || !toolName || !callId) return null;
  if (typeof b.kind !== "string" || !KINDS.includes(b.kind)) return null;
  if (typeof b.truncated !== "boolean" || typeof b.protected !== "boolean")
    return null;
  if (b.instructions !== undefined && typeof b.instructions !== "boolean")
    return null;
  const args = b.args;
  if (typeof args !== "object" || args === null || Array.isArray(args))
    return null;

  let truncated = b.truncated;
  // fromEntries defines own properties, so a "__proto__" key stays data.
  const safeArgs: Record<string, unknown> = Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (typeof value === "string" && value.length > MAX_DISPLAY_CHARS) {
        truncated = true;
        return [key, value.slice(0, MAX_DISPLAY_CHARS)];
      }
      return [key, value];
    }),
  );
  return {
    sessionId,
    toolName,
    callId,
    args: safeArgs,
    truncated,
    kind: b.kind as ApprovalKind,
    protected: b.protected,
    instructions: b.instructions === true,
  };
}

export const DIALOG_TITLE = "AI 代理想要執行動作";
export const BUTTON_ONCE = "允許一次";
export const BUTTON_SESSION = "這次對話都允許";
export const BUTTON_REJECT = "拒絕";

function isCommandName(name: string): boolean {
  return (
    name === "pwsh" ||
    name === "bash" ||
    name === "workflow" ||
    name.startsWith("job_")
  );
}

/** A session allow is offered only for an `ask` write, never protected, cut or command-like. */
export function offersSessionAllow(req: ApprovalRequest): boolean {
  return (
    req.kind === "ask" &&
    !req.protected &&
    !req.instructions &&
    !req.truncated &&
    !isCommandName(req.toolName) &&
    FILE_TOOLS.has(req.toolName)
  );
}

/** Longest command, path or patch-header block the dialog shows. */
export const BLOCK_CAP = 2000;
const FOLDER_CAP = 300;

/** Characters that hide or reorder text: bidi, zero-width, line separators, controls. */
const INVISIBLE =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\u{E0000}-\u{E007F}]/u;

function escape(ch: string): string {
  const hex = (ch.codePointAt(0) ?? 0).toString(16).toUpperCase();
  return `‹U+${hex.padStart(4, "0")}›`;
}

/**
 * Makes text safe to show: invisible and control characters become `‹U+XXXX›`, leading and
 * trailing whitespace is shown, and the result is cut at `cap` display characters.
 * `\n` and `\t` inside the text survive only when `multiline` is set.
 */
export function showText(
  value: string,
  cap: number,
  multiline: boolean,
): { text: string; cut: boolean } {
  const chars = Array.from(value);
  let lead = 0;
  while (lead < chars.length && /\s/u.test(chars[lead]!)) lead += 1;
  let trail = chars.length;
  while (trail > lead && /\s/u.test(chars[trail - 1]!)) trail -= 1;
  let out = "";
  for (const [i, ch] of chars.entries()) {
    const keep = multiline && (ch === "\n" || ch === "\t");
    const edge = i < lead || i >= trail;
    const piece =
      (edge && /\s/u.test(ch)) ||
      (!keep && INVISIBLE.test(ch)) ||
      (!multiline && (ch === "\n" || ch === "\t"))
        ? escape(ch)
        : ch;
    if (out.length + piece.length > cap) return { text: out, cut: true };
    out += piece;
  }
  return { text: out, cut: false };
}

function block(text: string): string {
  return text
    .split("\n")
    .map((line) => `│ ${line}`)
    .join("\n");
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

const PATCH_HEADER = /^\*\*\* (?:Add File|Delete File|Update File|Move to): /;

function patchHeaders(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const headers = input
    .split("\n")
    .map((line) => line.replace(/\r$/, ""))
    .filter((line) => PATCH_HEADER.test(line));
  return headers.length > 0 ? headers.join("\n") : null;
}

export type DialogSpec = {
  title: string;
  message: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
};

/**
 * The dialog for a request, or null when nothing meaningful can be shown (the caller must
 * then reject). Order: warnings, working folder, then the command or path alone in a quoted
 * block, so nothing inside it can pass for text above it.
 */
export function buildDialog(req: ApprovalRequest): DialogSpec | null {
  const header: string[] = [];
  let content: string | null = null;
  let folder: string | null = null;
  let fallback = false; // the expected field is missing: show the raw arguments instead
  let note = req.truncated; // show the "cut" line
  const hasArgs = Object.keys(req.args).length > 0;
  const writeHeader = req.instructions
    ? "寫入 AI 代理會自動讀取的檔案"
    : "寫入工作區以外的檔案";

  // job_* tools manage a running command (job id, reason); they carry no command text.
  if (isCommandName(req.toolName) && !req.toolName.startsWith("job_")) {
    header.push("執行指令");
    content = nonEmptyString(req.args.command);
    folder = nonEmptyString(req.args.workdir);
    fallback = content === null;
  } else if (req.toolName === "apply_patch") {
    header.push(writeHeader);
    content = patchHeaders(req.args.input);
    fallback = content === null;
  } else if (FILE_TOOLS.has(req.toolName)) {
    header.push(writeHeader);
    content = nonEmptyString(req.args.file_path);
    fallback = content === null;
  } else {
    header.push(`執行工具：${showText(req.toolName, FOLDER_CAP, false).text}`);
    if (hasArgs) {
      content = JSON.stringify(req.args, null, 2);
    }
  }
  if (fallback) {
    if (!hasArgs) return null;
    content = JSON.stringify(req.args, null, 2);
    header.push("（無法解析內容，以原始資料顯示）");
  }

  // Paths are one line, so a newline in one is shown, not honoured.
  const singleLine =
    !fallback && (req.toolName === "write" || req.toolName === "edit");
  let body = "";
  if (content !== null) {
    const shown = showText(content, BLOCK_CAP, !singleLine);
    if (shown.cut) note = true;
    body = block(shown.text);
  }
  let folderLine = "";
  if (folder !== null) {
    const shown = showText(folder, FOLDER_CAP, false);
    if (shown.cut) note = true;
    folderLine = `工作資料夾：${shown.text}`;
  }

  const warnings: string[] = [];
  if (req.kind === "escalation")
    warnings.push("在沙箱外執行（可以動到工作區以外的地方）");
  if (req.protected) warnings.push("⚠ 這會動到 AI日曆自己的資料");
  if (req.instructions)
    warnings.push("⚠ AI 代理之後的每次對話都會讀取這個檔案，當成指示或技能");
  if (note) warnings.push("（內容過長，已截斷顯示）");
  const lines = warnings.flatMap((w) => [w, ""]);
  lines.push(...header);
  if (folderLine) lines.push(folderLine);
  if (body) lines.push("", body);

  const buttons = [BUTTON_ONCE];
  if (!fallback && offersSessionAllow({ ...req, truncated: note }))
    buttons.push(BUTTON_SESSION);
  buttons.push(BUTTON_REJECT);
  const reject = buttons.length - 1;
  return {
    title: DIALOG_TITLE,
    message: lines.join("\n"),
    buttons,
    defaultId: reject,
    cancelId: reject,
  };
}

/** Maps the clicked button back to an outcome; anything unexpected is a rejection. */
export function outcomeForButton(
  req: ApprovalRequest,
  spec: DialogSpec,
  response: number,
): ApprovalOutcome {
  const label = spec.buttons[response];
  if (label === BUTTON_ONCE) return "allowed-once";
  if (label === BUTTON_SESSION && offersSessionAllow(req))
    return "allow-session";
  return "rejected";
}
