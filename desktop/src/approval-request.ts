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
};

/** Longest string the dialog shows; the plugin already cuts at 8 KB, so this is a backstop. */
export const MAX_DISPLAY_CHARS = 10_000;
const MAX_ID_CHARS = 200;
const KINDS: readonly string[] = ["ask", "ask-no-session", "escalation"];
const FILE_TOOLS = new Set([
  "write",
  "edit",
  "apply_patch",
  "str_replace_editor",
]);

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
  const args = b.args;
  if (typeof args !== "object" || args === null || Array.isArray(args))
    return null;

  let truncated = b.truncated;
  const safeArgs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" && value.length > MAX_DISPLAY_CHARS) {
      safeArgs[key] = value.slice(0, MAX_DISPLAY_CHARS);
      truncated = true;
    } else {
      safeArgs[key] = value;
    }
  }
  return {
    sessionId,
    toolName,
    callId,
    args: safeArgs,
    truncated,
    kind: b.kind as ApprovalKind,
    protected: b.protected,
  };
}

export const DIALOG_TITLE = "隨時問想要執行動作";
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
    !req.truncated &&
    !isCommandName(req.toolName)
  );
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export type DialogSpec = {
  title: string;
  message: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
};

export function buildDialog(req: ApprovalRequest): DialogSpec {
  const lines: string[] = [];
  if (req.kind === "escalation") {
    lines.push("在沙箱外執行（可以動到工作區以外的地方）");
    const command = text(req.args.command) || text(req.args.script);
    if (command) lines.push("", command);
  } else if (isCommandName(req.toolName)) {
    lines.push("執行指令", "", text(req.args.command) || text(req.args.script));
    const dir = text(req.args.workdir) || text(req.args.cwd);
    if (dir) lines.push("", `工作資料夾：${dir}`);
  } else if (FILE_TOOLS.has(req.toolName)) {
    lines.push("寫入工作區以外的檔案");
    const target = text(req.args.file_path);
    if (target) lines.push("", target);
  } else {
    lines.push(`執行工具：${req.toolName}`);
  }
  if (req.protected) lines.push("", "⚠ 這會動到學習排程自己的資料");
  if (req.truncated) lines.push("", "（內容過長，已截斷顯示）");

  const buttons = [BUTTON_ONCE];
  if (offersSessionAllow(req)) buttons.push(BUTTON_SESSION);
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
