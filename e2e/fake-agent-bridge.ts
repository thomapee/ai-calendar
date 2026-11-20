// A scripted stand-in for the desktop shell's `window.planner`, installed with
// `page.addInitScript(fakeAgentBridge)`. Self-contained: Playwright serializes the function.
// Prompts steer it: one containing 指令 asks to run a command; one containing 等很久 keeps the
// turn running until 停止; anything else streams a reply.

export function fakeAgentBridge() {
  type Entry = Record<string, unknown> & { id: string; type: string };
  type Snapshot = {
    keySet: boolean;
    runtime: { state: string };
    turn: { state: string; elapsedS?: number; phase?: string };
    entries: Entry[];
  };
  const listeners = new Set<(s: Snapshot) => void>();
  const calls: Array<[string, ...unknown[]]> = [];
  let entries: Entry[] = [];
  let turn: Snapshot["turn"] = { state: "idle" };
  let next = 1;
  let pendingAsk: string | null = null;
  const snapshot = (): Snapshot => ({
    keySet: true,
    runtime: { state: "ready" },
    turn,
    entries,
  });
  const push = () => {
    const s = snapshot();
    for (const l of listeners) l(s);
  };
  const add = (e: Omit<Entry, "id">) => {
    const entry = { ...e, id: `e${next++}` } as Entry;
    entries = [...entries, entry];
    push();
    return entry.id;
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const end = () => {
    turn = { state: "idle" };
    push();
  };
  async function stream(text: string) {
    turn = { state: "running", elapsedS: 0, phase: "working" };
    const id = add({ type: "reply", text: "" });
    let shown = "";
    for (const ch of Array.from(text)) {
      await sleep(20);
      shown += ch;
      entries = entries.map((e) => (e.id === id ? { ...e, text: shown } : e));
      push();
    }
    end();
  }

  Object.assign(window, {
    __fakeAgent: { calls },
    planner: {
      isDesktop: true,
      apiKey: {
        status: () => Promise.resolve({ set: true }),
        save: () => Promise.resolve({ ok: true }),
        clear: () => Promise.resolve(),
      },
      agent: {
        open: () => {
          calls.push(["open"]);
          return Promise.resolve(snapshot());
        },
        restart: () => Promise.resolve(snapshot()),
        newConversation: () => {
          calls.push(["newConversation"]);
          entries = [];
          turn = { state: "idle" };
          return Promise.resolve(snapshot());
        },
        send: (text: string) => {
          calls.push(["send", text]);
          if (turn.state === "running") return Promise.resolve({ ok: false });
          turn = { state: "running", elapsedS: 0, phase: "thinking" };
          add({ type: "user", text });
          void (async () => {
            await sleep(100);
            if (text.includes("指令")) {
              add({
                type: "tool",
                kind: "execute",
                plannerTool: null,
                status: "running",
                reason: null,
              });
              turn = {
                state: "running",
                elapsedS: 1,
                phase: "waiting-for-you",
              };
              pendingAsk = add({
                type: "ask",
                kind: "command",
                command: "python main.py",
                folder: "C:\\Users\\王小明\\Documents\\AI日曆工作區",
                description: "執行報告的程式",
                answer: null,
              });
            } else if (text.includes("等很久")) {
              turn = { state: "running", elapsedS: 3, phase: "thinking" };
              push();
            } else {
              await stream("这周没有事项，视频可以晚点看。");
            }
          })();
          return Promise.resolve({ ok: true });
        },
        cancel: () => {
          calls.push(["cancel"]);
          if (turn.state === "running") {
            turn = { state: "idle" };
            add({ type: "notice", code: "cancelled" });
          }
          return Promise.resolve();
        },
        answer: (askId: string, allow: boolean) => {
          calls.push(["answer", askId, allow]);
          if (askId !== pendingAsk) return Promise.resolve({ ok: false });
          pendingAsk = null;
          entries = entries.map((e) =>
            e.id === askId
              ? { ...e, answer: allow ? "allowed" : "refused" }
              : e.type === "tool" && e.status === "running"
                ? {
                    ...e,
                    status: allow ? "done" : "refused",
                    reason: allow ? null : "unsupported",
                  }
                : e,
          );
          push();
          void stream(allow ? "程式跑完了。" : "好，我改用別的方法。");
          return Promise.resolve({ ok: true });
        },
        onSnapshot: (cb: (s: Snapshot) => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
    },
  });
}
