import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PreviewBanner } from "./preview-banner";

const { refresh, push, router } = vi.hoisted(() => {
  const refresh = vi.fn();
  const push = vi.fn();
  return { refresh, push, router: { refresh, push } };
});
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const fetchMock = vi.fn();

function reply(stamp: string, previewId: string | null = null) {
  fetchMock.mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ previewId, stamp }),
  });
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  refresh.mockClear();
  push.mockClear();
  setVisibility("visible");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setVisibility("visible");
});

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("PreviewBanner", () => {
  it("shows the count and opens the preview", async () => {
    reply("s1", "p1");
    render(<PreviewBanner current={{ id: "p1", count: 3 }} stamp="s1" />);
    expect(
      screen.getByText("AI 代理提出了 3 項行事曆變更"),
    ).toBeInTheDocument();
    vi.useRealTimers();
    await userEvent.click(screen.getByRole("button", { name: "查看" }));
    expect(push).toHaveBeenCalledWith("/?preview=p1");
  });

  it("renders nothing without a pending preview", () => {
    reply("s0");
    const { container } = render(<PreviewBanner current={null} stamp="s0" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("polls the agent stamp every 5 s and refreshes only when it changes", async () => {
    reply("s1", "p1");
    render(<PreviewBanner current={{ id: "p1", count: 3 }} stamp="s1" />);
    await tick(5000);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/agent/stamp",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(refresh).not.toHaveBeenCalled();

    // A new draft or a completed step changes the stamp, not the preview id.
    reply("s2", "p1");
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);

    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("takes the stamp of the re-rendered page as the one it has seen", async () => {
    reply("s9", "p9");
    const { rerender } = render(<PreviewBanner current={null} stamp="s0" />);
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);

    rerender(<PreviewBanner current={{ id: "p9", count: 1 }} stamp="s9" />);
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);

    reply("s10");
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("does not poll while the window is hidden, and resumes when visible", async () => {
    reply("s1", "p1");
    render(<PreviewBanner current={{ id: "p1", count: 3 }} stamp="s1" />);
    setVisibility("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await tick(20_000);
    expect(fetchMock).not.toHaveBeenCalled();

    setVisibility("visible");
    reply("s2", "p2");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await tick(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores a reply without a string stamp", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ previewId: null }),
    });
    render(<PreviewBanner current={null} stamp="s1" />);
    await tick(5000);
    expect(fetchMock).toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("ignores a failed poll", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    render(<PreviewBanner current={{ id: "p1", count: 3 }} stamp="s1" />);
    await tick(5000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
