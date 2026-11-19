import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setItemStatusAction, setStepStatusAction } from "@/app/actions/items";
import type { InboxItem } from "@/server/planner/items";
import { Inbox, type DragPayload } from "./inbox";

vi.mock("@/app/actions/items");
vi.mock("@/app/actions/capture");
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const TZ = "Asia/Taipei";
// 2026-11-16 12:00 in Taipei.
const NOW = Date.parse("2026-11-16T04:00:00Z");

function item(over: Partial<InboxItem>): InboxItem {
  return {
    id: "i1",
    kind: "assignment",
    title: "作業一",
    courseId: null,
    due: null,
    notes: null,
    estimateMinutes: null,
    status: "open",
    origin: "manual",
    createdAt: "2026-11-01T00:00:00.000Z",
    sourceId: null,
    eventKey: null,
    editedFields: "[]",
    sourceRemoved: false,
    courseName: null,
    courseColor: null,
    steps: [],
    ...over,
  };
}

describe("Inbox", () => {
  beforeEach(() => {
    vi.mocked(setItemStatusAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    vi.mocked(setStepStatusAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
  });

  it("renders items in the given order", () => {
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        items={[
          item({ id: "a", title: "第一項" }),
          item({ id: "b", title: "第二項" }),
        ]}
      />,
    );
    const titles = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(titles[0]).toContain("第一項");
    expect(titles[1]).toContain("第二項");
  });

  it("shows days left for a future due date", () => {
    // 2026-11-20 23:59 Taipei is 4 calendar days after 11/16.
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        items={[item({ due: "2026-11-20T15:59:00.000Z" })]}
      />,
    );
    expect(screen.getByText(/還有 4 天/)).toBeInTheDocument();
    expect(screen.getByText(/11\/20（五）23:59/)).toBeInTheDocument();
  });

  it("shows 今天截止 when due later today", () => {
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        items={[item({ due: "2026-11-16T15:59:00.000Z" })]}
      />,
    );
    expect(screen.getByText(/今天截止/)).toBeInTheDocument();
  });

  it("shows 已過截止 for a past due date", () => {
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        items={[item({ due: "2026-11-14T15:59:00.000Z" })]}
      />,
    );
    expect(screen.getByText(/已過截止/)).toBeInTheDocument();
  });

  describe("拆成步驟", () => {
    const step = {
      id: "s1",
      itemId: "i1",
      title: "步驟",
      minutes: 30,
      position: 0,
      updatedAt: null,
      status: "todo" as const,
      scheduled: false,
    };

    it("shows on an item with no steps and no pending draft", () => {
      render(<Inbox courses={[]} tz={TZ} now={NOW} items={[item({})]} />);
      expect(
        screen.getByRole("button", { name: "拆成步驟" }),
      ).toBeInTheDocument();
    });

    it("is hidden once the item has steps", () => {
      render(
        <Inbox
          courses={[]}
          tz={TZ}
          now={NOW}
          items={[item({ steps: [step] })]}
        />,
      );
      expect(screen.queryByRole("button", { name: "拆成步驟" })).toBeNull();
    });

    it("shows the draft editor instead when a split draft is pending", () => {
      render(
        <Inbox
          courses={[]}
          tz={TZ}
          now={NOW}
          items={[item({})]}
          splitDrafts={{
            i1: { id: "d1", steps: [{ title: "找資料", minutes: 60 }] },
          }}
        />,
      );
      expect(screen.queryByRole("button", { name: "拆成步驟" })).toBeNull();
      expect(screen.getByLabelText("步驟 1 名稱")).toHaveValue("找資料");
    });
  });

  it("shows the empty state", () => {
    render(<Inbox courses={[]} tz={TZ} now={NOW} items={[]} />);
    expect(
      screen.getByText("待安排是空的。新增一項作業或考試開始吧。"),
    ).toBeInTheDocument();
  });

  it("marks scheduled steps as 已排", () => {
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        items={[
          item({
            steps: [
              {
                id: "s1",
                itemId: "i1",
                title: "查資料",
                minutes: 45,
                position: 0,
                updatedAt: null,
                status: "todo",
                scheduled: true,
              },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("已排")).toBeInTheDocument();
    expect(screen.getByText(/45 分鐘/)).toBeInTheDocument();
  });

  it("completes an item with its id", async () => {
    render(
      <Inbox courses={[]} tz={TZ} now={NOW} items={[item({ id: "item-9" })]} />,
    );
    const row = screen.getByRole("listitem");
    await userEvent.click(within(row).getByRole("button", { name: "完成" }));
    expect(setItemStatusAction).toHaveBeenCalledWith("item-9", "done");
  });

  it("shows a save error when an action throws", async () => {
    vi.mocked(setItemStatusAction).mockRejectedValue(new Error("network"));
    render(<Inbox courses={[]} tz={TZ} now={NOW} items={[item({})]} />);
    await userEvent.click(screen.getAllByRole("button", { name: "完成" })[0]!);
    expect(
      await screen.findByText("儲存失敗，請重新整理後再試"),
    ).toBeInTheDocument();
  });

  it("caps a dragged item at 120 minutes, defaults to 60, keeps step minutes", () => {
    const onDragStart = vi.fn<(p: DragPayload) => void>();
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        onDragStart={onDragStart}
        items={[
          item({
            id: "big",
            title: "大作業",
            estimateMinutes: 600,
            steps: [
              {
                id: "s1",
                itemId: "big",
                title: "查資料",
                minutes: 180,
                position: 0,
                updatedAt: null,
                status: "todo",
                scheduled: false,
              },
            ],
          }),
          item({ id: "small", title: "小作業", estimateMinutes: 45 }),
          item({ id: "none", title: "沒估時" }),
        ]}
      />,
    );
    const dragMinutes = (label: string) => {
      fireEvent.dragStart(screen.getByLabelText(label), {
        dataTransfer: { setData: vi.fn() },
      });
      return onDragStart.mock.lastCall?.[0].minutes;
    };
    expect(dragMinutes("拖曳 大作業")).toBe(120);
    expect(dragMinutes("拖曳 小作業")).toBe(45);
    expect(dragMinutes("拖曳 沒估時")).toBe(60);
    expect(dragMinutes("拖曳 查資料")).toBe(180);
  });

  it("shows 外部行事曆已移除 only for items whose source is gone", () => {
    render(
      <Inbox
        courses={[]}
        tz={TZ}
        now={NOW}
        items={[
          item({ id: "a", title: "有來源" }),
          item({ id: "b", title: "沒來源", sourceRemoved: true }),
        ]}
      />,
    );
    expect(screen.getAllByText("外部行事曆已移除")).toHaveLength(1);
    const [, gone] = screen.getAllByRole("listitem");
    expect(within(gone!).getByText("外部行事曆已移除")).toBeInTheDocument();
  });

  it("opens the edit form from 編輯 and closes it with 取消", async () => {
    render(<Inbox courses={[]} tz={TZ} now={NOW} items={[item({})]} />);
    expect(screen.queryByLabelText("標題")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "編輯" }));
    expect(screen.getByLabelText("標題")).toHaveValue("作業一");
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByLabelText("標題")).not.toBeInTheDocument();
  });

  describe("step buttons", () => {
    const withStep = () => [
      item({
        steps: [
          {
            id: "s1",
            itemId: "i1",
            title: "查資料",
            minutes: 45,
            position: 0,
            updatedAt: null,
            status: "todo",
            scheduled: false,
          },
        ],
      }),
    ];

    it("marks a step done", async () => {
      render(<Inbox courses={[]} tz={TZ} now={NOW} items={withStep()} />);
      const step = screen.getByText("查資料").closest("li")!;
      await userEvent.click(within(step).getByRole("button", { name: "完成" }));
      expect(setStepStatusAction).toHaveBeenCalledWith("s1", "done");
    });

    it("marks a step dropped with 不做了", async () => {
      render(<Inbox courses={[]} tz={TZ} now={NOW} items={withStep()} />);
      const step = screen.getByText("查資料").closest("li")!;
      await userEvent.click(
        within(step).getByRole("button", { name: "不做了" }),
      );
      expect(setStepStatusAction).toHaveBeenCalledWith("s1", "dropped");
    });

    it("shows the error of a failing step action", async () => {
      vi.mocked(setStepStatusAction).mockResolvedValue({
        ok: false,
        error: "找不到這個步驟",
      });
      render(<Inbox courses={[]} tz={TZ} now={NOW} items={withStep()} />);
      const step = screen.getByText("查資料").closest("li")!;
      await userEvent.click(within(step).getByRole("button", { name: "完成" }));
      expect(await screen.findByText("找不到這個步驟")).toBeInTheDocument();
    });
  });
});
