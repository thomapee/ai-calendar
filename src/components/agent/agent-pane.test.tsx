import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { acknowledgeAgentNotice } from "@/app/actions/agent";
import type { AgentStatus, PlannerBridge } from "@/lib/desktop-bridge";
import { AgentPane } from "./agent-pane";

vi.mock("@/app/actions/agent", () => ({ acknowledgeAgentNotice: vi.fn() }));

const { replace, router } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, refresh: vi.fn(), push: vi.fn() } };
});
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const win = window as unknown as { planner?: PlannerBridge };

function fakeBridge(opened: AgentStatus) {
  let listener: ((s: AgentStatus) => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const agent = {
    open: vi.fn<PlannerBridge["agent"]["open"]>(() => Promise.resolve(opened)),
    setBounds: vi.fn<PlannerBridge["agent"]["setBounds"]>(() =>
      Promise.resolve(true),
    ),
    hide: vi.fn<PlannerBridge["agent"]["hide"]>(() => Promise.resolve()),
    restart: vi.fn<PlannerBridge["agent"]["restart"]>(() =>
      Promise.resolve({
        state: "starting",
        elapsedS: 0,
        settingsWritable: false,
      }),
    ),
    prefill: vi.fn<PlannerBridge["agent"]["prefill"]>(() =>
      Promise.resolve({ ok: true }),
    ),
    onStatus: vi.fn<PlannerBridge["agent"]["onStatus"]>((cb) => {
      listener = cb;
      return unsubscribe;
    }),
  };
  win.planner = {
    isDesktop: true,
    apiKey: {
      status: vi.fn(),
      save: vi.fn(),
      clear: vi.fn(),
    },
    agent,
  };
  const push = (s: AgentStatus) =>
    act(() => {
      listener?.(s);
    });
  return { agent, push, unsubscribe };
}

const STARTING: AgentStatus = {
  state: "starting",
  elapsedS: 12,
  settingsWritable: false,
};

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.mocked(acknowledgeAgentNotice).mockReset();
  replace.mockClear();
});
afterEach(() => {
  delete win.planner;
  vi.unstubAllGlobals();
});

describe("AgentPane", () => {
  it("says it needs the desktop app outside Electron", () => {
    render(<AgentPane acknowledged={false} prefill={null} />);
    expect(screen.getByText("AI 代理只能在桌面版使用")).toBeInTheDocument();
    expect(screen.queryByText("開啟 AI 代理之前")).toBeNull();
  });

  it("shows the privacy notice and does not open until it is acknowledged", async () => {
    const { agent } = fakeBridge(STARTING);
    vi.mocked(acknowledgeAgentNotice).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    render(<AgentPane acknowledged={false} prefill={null} />);
    expect(
      screen.getByRole("heading", { name: "開啟 AI 代理之前" }),
    ).toBeInTheDocument();
    for (const line of [
      "AI 代理可以執行指令、讀取這台電腦上你能開啟的任何檔案，也能連上網路，所以網頁內容可能影響它的行為。",
      "它讀到的內容，也可能被它透過網路送出去（例如放在網址裡）。",
      "執行指令、寫入工作區以外的檔案，或寫入 AI 代理會當成指示讀取的檔案（例如 AGENTS.md）之前，都會先問你；在「AI日曆工作區」裡寫一般檔案不會問。",
      "你的 API 金鑰不會直接交給它。",
      "你提供的圖片會傳送給 DeepSeek。",
    ])
      expect(screen.getByText(line)).toBeInTheDocument();
    expect(agent.open).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "我了解，開啟 AI 代理" }),
    );
    expect(acknowledgeAgentNotice).toHaveBeenCalledWith(true);
    expect(agent.open).toHaveBeenCalledTimes(1);
    const rect = agent.open.mock.calls[0]?.[0];
    expect(Object.keys(rect ?? {}).sort()).toEqual([
      "height",
      "width",
      "x",
      "y",
    ]);
    expect(Object.values(rect ?? {}).every(Number.isFinite)).toBe(true);
    expect(screen.queryByText("開啟 AI 代理之前")).toBeNull();
  });

  it("keeps the notice when the acknowledgement fails", async () => {
    const { agent } = fakeBridge(STARTING);
    vi.mocked(acknowledgeAgentNotice).mockResolvedValue({
      ok: false,
      error: "儲存失敗，請再試一次",
    });
    render(<AgentPane acknowledged={false} prefill={null} />);
    await userEvent.click(
      screen.getByRole("button", { name: "我了解，開啟 AI 代理" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "儲存失敗，請再試一次",
    );
    expect(agent.open).not.toHaveBeenCalled();
  });

  it("shows the seconds while starting, then gets out of the view's way", async () => {
    const { agent, push } = fakeBridge(STARTING);
    render(<AgentPane acknowledged prefill={null} />);
    expect(
      await screen.findByText("AI 代理啟動中…（12 秒）"),
    ).toBeInTheDocument();
    expect(agent.open).toHaveBeenCalledTimes(1);
    push({ state: "starting", elapsedS: 13, settingsWritable: false });
    expect(screen.getByText("AI 代理啟動中…（13 秒）")).toBeInTheDocument();
    push({ state: "ready", settingsWritable: true });
    expect(screen.queryByText(/AI 代理啟動中/)).toBeNull();
    expect(screen.queryByText("AI 代理的設定目前無法儲存")).toBeNull();
  });

  it("notes, without blocking, that dsh settings could not be saved", async () => {
    fakeBridge({ state: "ready", settingsWritable: false });
    render(<AgentPane acknowledged prefill={null} />);
    expect(
      await screen.findByText("AI 代理的設定目前無法儲存"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新啟動" })).toBeNull();
  });

  it("offers 重新啟動 when dsh failed", async () => {
    const { agent, push } = fakeBridge({
      state: "failed",
      settingsWritable: false,
    });
    render(<AgentPane acknowledged prefill={null} />);
    expect(await screen.findByText("AI 代理無法啟動")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "重新啟動" }));
    expect(agent.restart).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("AI 代理啟動中…（0 秒）"),
    ).toBeInTheDocument();
    push({ state: "failed", settingsWritable: false });
    expect(screen.getByRole("button", { name: "重新啟動" })).toBeEnabled();
  });

  it("hides the view and unsubscribes when the tab is left", async () => {
    const { agent, unsubscribe } = fakeBridge(STARTING);
    const { unmount } = render(<AgentPane acknowledged prefill={null} />);
    await screen.findByText("AI 代理啟動中…（12 秒）");
    unmount();
    expect(agent.hide).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("hands a 交給 AI 代理 prompt to main once, even before the notice, and drops it from the URL", async () => {
    const { agent } = fakeBridge(STARTING);
    const { rerender } = render(
      <AgentPane acknowledged={false} prefill="請幫我處理這項作業：期末報告" />,
    );
    await act(() => Promise.resolve());
    expect(agent.prefill).toHaveBeenCalledExactlyOnceWith(
      "請幫我處理這項作業：期末報告",
    );
    expect(replace).toHaveBeenCalledWith("/agent");
    // Queued in main: dsh is not started by it.
    expect(agent.open).not.toHaveBeenCalled();
    rerender(
      <AgentPane acknowledged={false} prefill="請幫我處理這項作業：期末報告" />,
    );
    expect(agent.prefill).toHaveBeenCalledTimes(1);
  });
});
