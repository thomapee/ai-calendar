import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { acknowledgeAgentNotice } from "@/app/actions/agent";
import type { AgentSnapshot, PlannerBridge } from "@/lib/desktop-bridge";
import { AgentPane } from "./agent-pane";

vi.mock("@/app/actions/agent", () => ({ acknowledgeAgentNotice: vi.fn() }));

const { replace, router } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, refresh: vi.fn(), push: vi.fn() } };
});
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const win = window as unknown as { planner?: PlannerBridge };

const snap = (over: Partial<AgentSnapshot> = {}): AgentSnapshot => ({
  keySet: true,
  runtime: { state: "ready" },
  turn: { state: "idle" },
  entries: [],
  ...over,
});
const STARTING = snap({ runtime: { state: "starting", elapsedS: 12 } });

function fakeBridge(opened: AgentSnapshot, keySet = true) {
  let listener: ((s: AgentSnapshot) => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const agent = {
    open: vi.fn<PlannerBridge["agent"]["open"]>(() => Promise.resolve(opened)),
    restart: vi.fn<PlannerBridge["agent"]["restart"]>(() =>
      Promise.resolve(snap({ runtime: { state: "starting", elapsedS: 0 } })),
    ),
    newConversation: vi.fn<PlannerBridge["agent"]["newConversation"]>(() =>
      Promise.resolve(opened),
    ),
    send: vi.fn<PlannerBridge["agent"]["send"]>(() =>
      Promise.resolve({ ok: true }),
    ),
    cancel: vi.fn<PlannerBridge["agent"]["cancel"]>(() => Promise.resolve()),
    answer: vi.fn<PlannerBridge["agent"]["answer"]>(() =>
      Promise.resolve({ ok: true }),
    ),
    onSnapshot: vi.fn<PlannerBridge["agent"]["onSnapshot"]>((cb) => {
      listener = cb;
      return unsubscribe;
    }),
  };
  win.planner = {
    isDesktop: true,
    apiKey: {
      status: vi.fn(() => Promise.resolve({ set: keySet })),
      save: vi.fn(),
      clear: vi.fn(),
    },
    agent,
  };
  const push = (s: AgentSnapshot) =>
    act(() => {
      listener?.(s);
    });
  return { agent, push, unsubscribe };
}

beforeEach(() => {
  vi.mocked(acknowledgeAgentNotice).mockReset();
  replace.mockClear();
});
afterEach(() => {
  delete win.planner;
});

describe("AgentPane", () => {
  it("no bridge → AI 代理只能在桌面版使用", () => {
    render(<AgentPane acknowledged={false} prefill={null} />);
    expect(screen.getByText("AI 代理只能在桌面版使用")).toBeInTheDocument();
    expect(screen.queryByText("開啟 AI 代理之前")).toBeNull();
  });

  it("the notice comes first and open() only after it", async () => {
    const { agent } = fakeBridge(snap());
    vi.mocked(acknowledgeAgentNotice).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    render(<AgentPane acknowledged={false} prefill={null} />);
    expect(
      screen.getByRole("heading", { name: "開啟 AI 代理之前" }),
    ).toBeInTheDocument();
    await act(() => Promise.resolve());
    expect(agent.open).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "我了解，開啟 AI 代理" }),
    );
    expect(acknowledgeAgentNotice).toHaveBeenCalledWith(true);
    expect(
      await screen.findByPlaceholderText("想請 AI 代理做什麼？"),
    ).toBeInTheDocument();
    expect(agent.open).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("開啟 AI 代理之前")).toBeNull();
  });

  it("keySet false → 尚未設定 Gemini API 金鑰 with 前往設定 and no open()", async () => {
    const { agent } = fakeBridge(snap(), false);
    render(<AgentPane acknowledged prefill={null} />);
    expect(
      await screen.findByText("尚未設定 Gemini API 金鑰"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "前往設定" })).toHaveAttribute(
      "href",
      "/settings",
    );
    expect(agent.open).not.toHaveBeenCalled();
  });

  it("a snapshot with keySet false shows the no-key copy too", async () => {
    const { push } = fakeBridge(snap());
    render(<AgentPane acknowledged prefill={null} />);
    await screen.findByPlaceholderText("想請 AI 代理做什麼？");
    push(snap({ keySet: false }));
    expect(screen.getByText("尚未設定 Gemini API 金鑰")).toBeInTheDocument();
  });

  it("starting shows 啟動中 with seconds", async () => {
    const { agent, push } = fakeBridge(STARTING);
    render(<AgentPane acknowledged prefill={null} />);
    expect(
      await screen.findByText("AI 代理啟動中…（12 秒）"),
    ).toBeInTheDocument();
    expect(agent.open).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
    push(snap({ runtime: { state: "starting", elapsedS: 13 } }));
    expect(screen.getByText("AI 代理啟動中…（13 秒）")).toBeInTheDocument();
    push(snap());
    expect(screen.queryByText(/AI 代理啟動中/)).toBeNull();
  });

  it("failed shows 重新啟動, which calls restart()", async () => {
    const { agent, push } = fakeBridge(snap({ runtime: { state: "failed" } }));
    render(<AgentPane acknowledged prefill={null} />);
    expect(await screen.findByText("AI 代理無法啟動")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "重新啟動" }));
    expect(agent.restart).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("AI 代理啟動中…（0 秒）"),
    ).toBeInTheDocument();
    push(snap({ runtime: { state: "failed" } }));
    expect(screen.getByRole("button", { name: "重新啟動" })).toBeEnabled();
  });

  it("a runtime that failed on the workspace .gemini says why", async () => {
    fakeBridge(
      snap({ runtime: { state: "failed", error: "quarantine_failed" } }),
    );
    render(<AgentPane acknowledged prefill={null} />);
    expect(
      await screen.findByText(
        "工作區裡的 .gemini 資料夾無法移開，請先把它移出「AI日曆工作區」再試一次。",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "重新啟動" }),
    ).toBeInTheDocument();
  });

  it("?item= fills the composer, calls newConversation() and sends nothing", async () => {
    const { agent } = fakeBridge(snap());
    render(<AgentPane acknowledged prefill="請幫我處理這項作業：期末報告" />);
    expect(
      await screen.findByDisplayValue("請幫我處理這項作業：期末報告"),
    ).toBeInTheDocument();
    expect(agent.newConversation).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/agent");
    expect(agent.send).not.toHaveBeenCalled();
  });

  it("a prompt that arrives after mount still fills the composer, once", async () => {
    const { agent } = fakeBridge(snap());
    // The router may draw its cached /agent first and the ?item= payload a moment later.
    const { rerender } = render(<AgentPane acknowledged prefill={null} />);
    expect(
      await screen.findByPlaceholderText("想請 AI 代理做什麼？"),
    ).toHaveValue("");
    rerender(<AgentPane acknowledged prefill="請幫我處理這項作業：期末報告" />);
    expect(
      await screen.findByDisplayValue("請幫我處理這項作業：期末報告"),
    ).toBeInTheDocument();
    // The URL drops ?item= and the next render carries no prompt: the composer keeps it.
    rerender(<AgentPane acknowledged prefill={null} />);
    expect(
      screen.getByDisplayValue("請幫我處理這項作業：期末報告"),
    ).toBeInTheDocument();
    expect(agent.newConversation).toHaveBeenCalledTimes(1);
    expect(agent.send).not.toHaveBeenCalled();
  });

  it("a remount shows the pending ask and answering it works", async () => {
    const pending = snap({
      turn: { state: "running", elapsedS: 30, phase: "waiting-for-you" },
      entries: [
        { type: "user", id: "e1", text: "幫我跑程式" },
        {
          type: "ask",
          id: "e2",
          kind: "command",
          command: "python main.py",
          folder: "C:\\ws",
          description: null,
          answer: null,
        },
      ],
    });
    const { agent, unsubscribe } = fakeBridge(pending);
    const first = render(<AgentPane acknowledged prefill={null} />);
    await screen.findByRole("heading", { name: "AI 代理想執行一個指令" });
    first.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    render(<AgentPane acknowledged prefill={null} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "允許執行" }),
    );
    expect(agent.answer).toHaveBeenCalledExactlyOnceWith("e2", true);
    expect(screen.getByText("已允許")).toBeInTheDocument();
  });
});
