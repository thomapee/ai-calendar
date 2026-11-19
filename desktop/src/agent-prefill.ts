// Electron-free: the 「交給 AI 代理」 prompt queue and the script that hands a prompt to dsh's page.

/** The planner-ui plugin's limit (desktop/resources/dsh/plugins/planner-ui). */
export const MAX_PROMPT_LENGTH = 8000;

/** The prompt from the planner renderer, or null unless it is a non-blank string ≤ 8,000. */
export function checkPrompt(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.trim() === "" || raw.length > MAX_PROMPT_LENGTH) return null;
  return raw;
}

/**
 * Holds the prompt until dsh is ready and its page has loaded; the newest prompt wins, and
 * each one is delivered once.
 */
export class PrefillQueue {
  private pending: string | null = null;
  private ready = false;

  constructor(private readonly deliver: (prompt: string) => void) {}

  push(prompt: string): void {
    this.pending = prompt;
    this.flush();
  }

  setReady(ready: boolean): void {
    this.ready = ready;
    this.flush();
  }

  private flush(): void {
    if (!this.ready || this.pending === null) return;
    const prompt = this.pending;
    this.pending = null;
    this.deliver(prompt);
  }
}

/**
 * JavaScript run in dsh's page (main world, `webContents.executeJavaScript`). The planner-ui
 * plugin only accepts a message whose source is its own window, so the post is made there.
 * It waits for the composer and for `readyText` (the workspace's name: dsh's startSession
 * fails with a toast until the page knows a workspace), posts, and posts again (the plugin
 * replaces its draft) until the composer shows the prompt's first line; resolves whether it did.
 */
export function prefillScript(
  prompt: string,
  { readyText, tickMs = 250 }: { readyText: string; tickMs?: number },
): string {
  return `(async () => {
  const prompt = ${JSON.stringify(prompt)};
  const probe = (prompt.split("\\n").find((l) => l.trim() !== "") ?? "").trim().slice(0, 40);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const composers = () => [...document.querySelectorAll("textarea,[contenteditable]")];
  const filled = () => composers().some((e) => String(e.value ?? e.innerText ?? "").includes(probe));
  // A newer delivery wins: this script stops as soon as another one has started.
  const gen = (window.__plannerPrefillGen = (window.__plannerPrefillGen ?? 0) + 1);
  const stale = () => window.__plannerPrefillGen !== gen;
  const readyText = ${JSON.stringify(readyText)};
  const ready = () => composers().length > 0 && String(document.body?.innerText ?? "").includes(readyText);
  for (let i = 0; i < 120 && !ready(); i++) {
    await sleep(${tickMs});
    if (stale()) return false;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    if (stale()) return false;
    window.postMessage({ type: "planner:prefill", prompt }, window.location.origin);
    for (let i = 0; i < 8; i++) {
      await sleep(${tickMs});
      if (stale()) return false;
      if (filled()) return true;
    }
  }
  return false;
})()`;
}
