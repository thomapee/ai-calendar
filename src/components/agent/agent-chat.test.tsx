import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AgentEntry,
  AgentSnapshot,
  PlannerBridge,
} from "@/lib/desktop-bridge";
import { AgentChat } from "./agent-chat";

function fakeAgent() {
  const snap: AgentSnapshot = {
    keySet: true,
    runtime: { state: "ready" },
    turn: { state: "idle" },
    entries: [],
  };
  return {
    open: vi.fn(() => Promise.resolve(snap)),
    restart: vi.fn(() => Promise.resolve(snap)),
    newConversation: vi.fn(() => Promise.resolve(snap)),
    send: vi.fn(() => Promise.resolve({ ok: true })),
    cancel: vi.fn(() => Promise.resolve()),
    answer: vi.fn(() => Promise.resolve({ ok: true })),
    onSnapshot: vi.fn(() => () => {}),
  } satisfies PlannerBridge["agent"];
}

const snapshot = (over: Partial<AgentSnapshot> = {}): AgentSnapshot => ({
  keySet: true,
  runtime: { state: "ready" },
  turn: { state: "idle" },
  entries: [],
  ...over,
});
const RUNNING: AgentSnapshot["turn"] = {
  state: "running",
  elapsedS: 4,
  phase: "thinking",
};

function setup(snap: AgentSnapshot, initialText = "") {
  const agent = fakeAgent();
  const onSnapshot = vi.fn();
  const view = render(
    <AgentChat
      agent={agent}
      snapshot={snap}
      initialText={initialText}
      onSnapshot={onSnapshot}
    />,
  );
  const composer = () => screen.getByPlaceholderText("想請 AI 代理做什麼？");
  const sendButton = () => screen.getByRole("button", { name: "送出" });
  return { agent, onSnapshot, composer, sendButton, ...view };
}

describe("AgentChat", () => {
  it("送出 sends the trimmed text and is disabled while running or empty", async () => {
    const t = setup(snapshot());
    expect(t.sendButton()).toBeDisabled();
    await userEvent.type(t.composer(), "  今天有什麼事？  ");
    expect(t.sendButton()).toBeEnabled();
    await userEvent.click(t.sendButton());
    expect(t.agent.send).toHaveBeenCalledExactlyOnceWith("今天有什麼事？");
    await waitFor(() => expect(t.composer()).toHaveValue(""));

    t.rerender(
      <AgentChat
        agent={t.agent}
        snapshot={snapshot({ turn: RUNNING })}
        initialText="還有嗎"
        onSnapshot={t.onSnapshot}
      />,
    );
    await userEvent.type(t.composer(), "還有嗎");
    expect(t.sendButton()).toBeDisabled();
  });

  it("Enter sends, Shift+Enter breaks the line", async () => {
    const t = setup(snapshot());
    await userEvent.type(t.composer(), "第一行{Shift>}{Enter}{/Shift}第二行");
    expect(t.composer()).toHaveValue("第一行\n第二行");
    await userEvent.type(t.composer(), "{Enter}");
    expect(t.agent.send).toHaveBeenCalledExactlyOnceWith("第一行\n第二行");
  });

  it("the composer takes at most 8,000 characters", () => {
    const t = setup(snapshot());
    expect(t.composer()).toHaveAttribute("maxLength", "8000");
  });

  it("starts with initialText in the composer and sends nothing", () => {
    const t = setup(snapshot(), "幫我拆解期末報告");
    expect(t.composer()).toHaveValue("幫我拆解期末報告");
    expect(t.agent.send).not.toHaveBeenCalled();
  });

  it("停止 calls cancel()", async () => {
    const t = setup(snapshot({ turn: RUNNING }));
    expect(screen.getByText("思考中…（4 秒）")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "停止" }));
    expect(t.agent.cancel).toHaveBeenCalledTimes(1);
  });

  it("停止 shows only while a turn runs", () => {
    setup(snapshot());
    expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
  });

  it("新對話 calls newConversation()", async () => {
    const t = setup(snapshot());
    await userEvent.click(screen.getByRole("button", { name: "新對話" }));
    expect(t.agent.newConversation).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(t.onSnapshot).toHaveBeenCalled());
  });

  it("a reply renders through the zh guard", async () => {
    setup(
      snapshot({
        entries: [
          { type: "user", id: "e1", text: "影片在哪" },
          { type: "reply", id: "e2", text: "这个视频在 `视频.mp4`" },
        ],
      }),
    );
    expect(
      await screen.findByText("這個影片在 `视频.mp4`"),
    ).toBeInTheDocument();
    expect(screen.getByText("影片在哪")).toBeInTheDocument();
  });

  it("a tool entry shows its zh label and suffix, never an English title", async () => {
    const entries: AgentEntry[] = [
      {
        type: "tool",
        id: "e1",
        kind: "other",
        plannerTool: "get_today",
        status: "done",
        reason: null,
      },
      {
        type: "tool",
        id: "e2",
        kind: "execute",
        plannerTool: null,
        status: "running",
        reason: null,
      },
      {
        type: "tool",
        id: "e3",
        kind: "edit",
        plannerTool: null,
        status: "failed",
        reason: null,
      },
      {
        type: "tool",
        id: "e4",
        kind: "edit",
        plannerTool: null,
        status: "refused",
        reason: "agent-config",
      },
    ];
    const { container } = setup(snapshot({ entries }));
    expect(screen.getByText("查看今天")).toBeInTheDocument();
    expect(screen.getByText("執行指令…")).toBeInTheDocument();
    expect(screen.getByText("寫入檔案（失敗）")).toBeInTheDocument();
    expect(screen.getByText("寫入檔案（已拒絕）")).toBeInTheDocument();
    await userEvent.click(screen.getByText("詳細"));
    expect(screen.getByText("AI 代理的設定檔不能寫入")).toBeVisible();
    expect(container.textContent).not.toMatch(/[A-Za-z]{4,}/);
  });

  it.each([
    ["bad_key", "Gemini API 金鑰無效", "前往設定"],
    ["no_key", "尚未設定 Gemini API 金鑰", "前往設定"],
  ] as const)("an error %s shows its copy and 前往設定", (code, copy, link) => {
    setup(
      snapshot({
        entries: [{ type: "error", id: "e1", code, retryText: null }],
      }),
    );
    expect(screen.getByText(copy)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: link })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("an error unavailable shows 重試, which sends retryText", async () => {
    const t = setup(
      snapshot({
        entries: [
          {
            type: "error",
            id: "e1",
            code: "unavailable",
            retryText: "今天有什麼事？",
          },
        ],
      }),
    );
    expect(screen.getByText("AI 暫時無法回應，請稍後再試")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "重試" }));
    expect(t.agent.send).toHaveBeenCalledExactlyOnceWith("今天有什麼事？");
  });

  it("no_credit and quarantine_failed show their copy without a button", () => {
    setup(
      snapshot({
        entries: [
          { type: "error", id: "e1", code: "no_credit", retryText: null },
          {
            type: "error",
            id: "e2",
            code: "quarantine_failed",
            retryText: null,
          },
        ],
      }),
    );
    expect(
      screen.getByText("Gemini API 額度已用完，請到 Google AI Studio 確認帳單"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "工作區裡的 .gemini 資料夾無法移開，請先把它移出「AI日曆工作區」再試一次。",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });

  it("notices render their copy", () => {
    setup(
      snapshot({
        entries: [
          { type: "notice", id: "e1", code: "restarted" },
          { type: "notice", id: "e2", code: "quarantined" },
          { type: "notice", id: "e3", code: "cancelled" },
        ],
      }),
    );
    expect(
      screen.getByText("AI 代理重新啟動了，它不記得之前的對話。"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "工作區裡的 .gemini 設定資料夾可能讓程式自動執行，已移到 AI日曆 的隔離資料夾。",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("已停止")).toBeInTheDocument();
  });

  it("an ask entry renders the ask card and answers through the bridge", async () => {
    const t = setup(
      snapshot({
        turn: { state: "running", elapsedS: 9, phase: "waiting-for-you" },
        entries: [
          {
            type: "ask",
            id: "e5",
            kind: "command",
            command: "node build.js",
            folder: "C:\\ws",
            description: null,
            answer: null,
          },
        ],
      }),
    );
    expect(screen.getByText("等你決定…")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "允許執行" }));
    expect(t.agent.answer).toHaveBeenCalledExactlyOnceWith("e5", true);
  });
});
