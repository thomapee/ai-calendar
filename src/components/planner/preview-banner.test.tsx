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

function reply(id: string | null) {
  fetchMock.mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ id }),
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
    reply("p1");
    render(<PreviewBanner current={{ id: "p1", count: 3 }} />);
    expect(screen.getByText("隨時問提出了 3 項行事曆變更")).toBeInTheDocument();
    vi.useRealTimers();
    await userEvent.click(screen.getByRole("button", { name: "查看" }));
    expect(push).toHaveBeenCalledWith("/?preview=p1");
  });

  it("renders nothing without a pending preview", () => {
    reply(null);
    const { container } = render(<PreviewBanner current={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("polls every 5 s and refreshes only when the id changes", async () => {
    reply("p1");
    render(<PreviewBanner current={{ id: "p1", count: 3 }} />);
    await tick(5000);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/previews/current",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(refresh).not.toHaveBeenCalled();

    reply("p2");
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);

    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes when a preview appears or disappears", async () => {
    reply("p9");
    const { rerender } = render(<PreviewBanner current={null} />);
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(1);

    reply(null);
    rerender(<PreviewBanner current={{ id: "p9", count: 1 }} />);
    await tick(5000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("does not poll while the window is hidden, and resumes when visible", async () => {
    reply("p1");
    render(<PreviewBanner current={{ id: "p1", count: 3 }} />);
    setVisibility("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await tick(20_000);
    expect(fetchMock).not.toHaveBeenCalled();

    setVisibility("visible");
    reply("p2");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await tick(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores a failed poll", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    render(<PreviewBanner current={{ id: "p1", count: 3 }} />);
    await tick(5000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
