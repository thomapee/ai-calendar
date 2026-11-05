import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  closeCheckinAction,
  rescheduleAllOverdueAction,
  resolveOverdueAction,
} from "@/app/actions/checkin";
import { localToUtcMs } from "@/lib/time";
import type { Checkin } from "@/server/planner/checkin";
import type { InboxItem } from "@/server/planner/items";
import { CheckinPanel } from "./checkin-panel";

vi.mock("@/app/actions/checkin");

const tz = "Asia/Taipei";

const dueItem = {
  id: "i1",
  title: "統計學 期中報告",
  due: "2026-11-07T15:59:00.000Z",
} as InboxItem;

const checkin: Checkin = {
  today: "2026-11-05",
  tomorrow: "2026-11-06",
  autoOpen: true,
  tomorrowEvents: [
    {
      id: "e1",
      kind: "class",
      title: "統計學",
      start: localToUtcMs("2026-11-06", "10:20", tz),
      end: localToUtcMs("2026-11-06", "12:10", tz),
      color: null,
    },
  ],
  dueSoon: [dueItem],
  overdue: [
    {
      blockId: "b1",
      title: "統計學：找資料",
      start: localToUtcMs("2026-11-05", "19:00", tz),
      end: localToUtcMs("2026-11-05", "20:00", tz),
      itemId: "i1",
      stepId: "s1",
    },
    {
      blockId: "b2",
      title: "統計學：寫大綱",
      start: localToUtcMs("2026-11-05", "20:00", tz),
      end: localToUtcMs("2026-11-05", "21:00", tz),
      itemId: "i1",
      stepId: "s2",
    },
  ],
};

const empty: Checkin = {
  ...checkin,
  tomorrowEvents: [],
  dueSoon: [],
  overdue: [],
};

function renderPanel(value: Checkin = checkin, onClose = vi.fn()) {
  render(<CheckinPanel checkin={value} tz={tz} onClose={onClose} />);
  return onClose;
}

beforeEach(() => {
  vi.mocked(resolveOverdueAction).mockResolvedValue({
    ok: true,
    data: undefined,
  });
  vi.mocked(rescheduleAllOverdueAction).mockResolvedValue({
    ok: true,
    data: 2,
  });
  vi.mocked(closeCheckinAction).mockResolvedValue({
    ok: true,
    data: undefined,
  });
});

describe("CheckinPanel", () => {
  it("renders the heading and the three sections", () => {
    renderPanel();
    const dialog = screen.getByRole("dialog", { name: "明天 11/6（五）" });
    expect(dialog).toHaveFocus();
    expect(within(dialog).getByText("明天的安排")).toBeInTheDocument();
    expect(within(dialog).getByText("10:20–12:10")).toBeInTheDocument();
    expect(within(dialog).getByText("三天內截止")).toBeInTheDocument();
    expect(within(dialog).getByText("統計學 期中報告")).toBeInTheDocument();
    expect(within(dialog).getByText("11/07（六）23:59")).toBeInTheDocument();
    expect(within(dialog).getByText("沒做完的時段")).toBeInTheDocument();
    expect(within(dialog).getByText("統計學：找資料")).toBeInTheDocument();
    expect(within(dialog).getByText("19:00–20:00")).toBeInTheDocument();
  });

  it("shows empty states and hides sections with nothing to ask", () => {
    renderPanel(empty);
    expect(screen.getByText("明天沒有安排。")).toBeInTheDocument();
    expect(screen.queryByText("三天內截止")).not.toBeInTheDocument();
    expect(screen.queryByText("沒做完的時段")).not.toBeInTheDocument();
    expect(screen.queryByText("全部放回待安排")).not.toBeInTheDocument();
  });

  it("resolves one block and removes its row", async () => {
    renderPanel();
    const row = screen.getByText("統計學：找資料").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "重排" }));
    expect(resolveOverdueAction).toHaveBeenCalledWith("b1", "reschedule");
    expect(screen.queryByText("統計學：找資料")).not.toBeInTheDocument();
    expect(screen.getByText("統計學：寫大綱")).toBeInTheDocument();
  });

  it("sends drop and done actions", async () => {
    renderPanel();
    const [first, second] = screen.getAllByRole("listitem").slice(-2);
    await userEvent.click(
      within(first!).getByRole("button", { name: "不做了" }),
    );
    expect(resolveOverdueAction).toHaveBeenCalledWith("b1", "drop");
    await userEvent.click(
      within(second!).getByRole("button", { name: "已完成" }),
    );
    expect(resolveOverdueAction).toHaveBeenCalledWith("b2", "done");
  });

  it("keeps the row and shows the error when an action fails", async () => {
    vi.mocked(resolveOverdueAction).mockResolvedValue({
      ok: false,
      error: "這個時段已處理過",
    });
    renderPanel();
    const row = screen.getByText("統計學：找資料").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "已完成" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "這個時段已處理過",
    );
    expect(screen.getByText("統計學：找資料")).toBeInTheDocument();
  });

  it("puts every overdue block back at once", async () => {
    renderPanel();
    await userEvent.click(
      screen.getByRole("button", { name: "全部放回待安排" }),
    );
    expect(rescheduleAllOverdueAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("沒做完的時段")).not.toBeInTheDocument();
  });

  it("closes with 知道了, reporting the blocks shown at open", async () => {
    const onClose = renderPanel();
    const row = screen.getByText("統計學：找資料").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "已完成" }));
    await userEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(closeCheckinAction).toHaveBeenCalledWith({
      blockIds: ["b1", "b2"],
      today: "2026-11-05",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape the same way", async () => {
    const onClose = renderPanel();
    await userEvent.keyboard("{Escape}");
    expect(closeCheckinAction).toHaveBeenCalledWith({
      blockIds: ["b1", "b2"],
      today: "2026-11-05",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open with the error when closing fails", async () => {
    vi.mocked(closeCheckinAction).mockResolvedValue({
      ok: false,
      error: "儲存失敗",
    });
    const onClose = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("儲存失敗");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("returns focus to the opener when it unmounts", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(
      <CheckinPanel checkin={checkin} tz={tz} onClose={vi.fn()} />,
    );
    expect(screen.getByRole("dialog")).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("closes once on a double Escape", async () => {
    const onClose = renderPanel();
    await userEvent.keyboard("{Escape}{Escape}");
    expect(closeCheckinAction).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape while composing text", () => {
    renderPanel();
    fireEvent.keyDown(document, { key: "Escape", isComposing: true });
    expect(closeCheckinAction).not.toHaveBeenCalled();
  });

  it("ignores Escape and disables 知道了 while a row action is pending", async () => {
    vi.mocked(resolveOverdueAction).mockReturnValue(new Promise(() => {}));
    renderPanel();
    const row = screen.getByText("統計學：找資料").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "已完成" }));
    expect(screen.getByRole("button", { name: "知道了" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(closeCheckinAction).not.toHaveBeenCalled();
  });

  it("keeps Tab and Shift+Tab inside the dialog", async () => {
    renderPanel();
    const buttons = within(screen.getByRole("dialog")).getAllByRole("button");
    buttons[buttons.length - 1]!.focus();
    await userEvent.tab();
    expect(buttons[0]).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(buttons[buttons.length - 1]).toHaveFocus();
  });

  it("labels all-day events 全天", () => {
    renderPanel({
      ...checkin,
      tomorrowEvents: [
        { ...checkin.tomorrowEvents[0]!, title: "校慶", allDay: true },
      ],
    });
    expect(screen.getByText("全天")).toBeInTheDocument();
  });

  it("closes with the ids captured at open after the props shrink", async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <CheckinPanel checkin={checkin} tz={tz} onClose={onClose} />,
    );
    rerender(
      <CheckinPanel
        checkin={{ ...checkin, overdue: checkin.overdue.slice(1) }}
        tz={tz}
        onClose={onClose}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(closeCheckinAction).toHaveBeenCalledWith({
      blockIds: ["b1", "b2"],
      today: "2026-11-05",
    });
  });
});
