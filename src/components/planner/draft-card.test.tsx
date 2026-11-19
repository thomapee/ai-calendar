import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  confirmItemDraftAction,
  discardDraftAction,
  removeDraftCardAction,
} from "@/app/actions/capture";
import { ItemDraft, type ItemDraftData } from "./draft-card";

vi.mock("@/app/actions/capture");

/** One input of the 截止 field group. */
const due = (part: "日期" | "時間") =>
  within(screen.getByRole("group", { name: "截止" })).getByLabelText(part);

const NOW = Date.parse("2026-11-16T04:00:00Z");
const TZ = "Asia/Taipei";
const COURSES = [
  { id: "c1", name: "統計學" },
  { id: "c2", name: "微積分" },
];
// 2026-11-20 23:59 in Taipei.
const DUE = "2026-11-20T15:59:00.000Z";

type Card = ItemDraftData["items"][number];

function card(over: Partial<Card> = {}): Card {
  return {
    kind: "assignment",
    title: "作業一",
    courseId: "c1",
    courseName: "統計學",
    due: DUE,
    needsConfirm: false,
    notes: null,
    cancelsClass: false,
    skipSessionId: null,
    duplicate: null,
    ...over,
  };
}

function setup(
  items: Card[],
  source: Pick<ItemDraftData, "hasSource" | "sourceText" | "fromAgent"> = {
    hasSource: false,
    sourceText: null,
  },
) {
  render(
    <ItemDraft
      draft={{ id: "d1", ...source, items }}
      courses={COURSES}
      tz={TZ}
      now={NOW}
    />,
  );
}

describe("ItemDraft", () => {
  beforeEach(() => {
    vi.mocked(confirmItemDraftAction).mockResolvedValue({ ok: true, data: 1 });
    vi.mocked(removeDraftCardAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    vi.mocked(discardDraftAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
  });

  it("starts from the card values", () => {
    setup([card({ notes: "附程式碼" })]);
    expect(screen.getByLabelText("標題")).toHaveValue("作業一");
    expect(screen.getByLabelText("課程")).toHaveValue("c1");
    expect(due("日期")).toHaveValue("2026-11-20");
    expect(due("時間")).toHaveValue("23:59");
    expect(screen.getByLabelText("備註")).toHaveValue("附程式碼");
    expect(
      within(screen.getByLabelText("課程")).getByText("（不指定）"),
    ).toBeInTheDocument();
  });

  it("shows the date, expiry and duplicate badges", () => {
    setup([
      card({
        needsConfirm: true,
        due: "2020-01-01T00:00:00.000Z",
        duplicate: { itemId: "i9", title: "作業 1" },
      }),
    ]);
    expect(screen.getByText("請確認日期")).toBeInTheDocument();
    expect(screen.getByText("已過截止")).toBeInTheDocument();
    expect(screen.getByText("可能重複：「作業 1」")).toBeInTheDocument();
  });

  it("shows no badge for a clean future card", () => {
    setup([card({ due: "2999-01-01T00:00:00.000Z" })]);
    expect(screen.queryByText("請確認日期")).not.toBeInTheDocument();
    expect(screen.queryByText("已過截止")).not.toBeInTheDocument();
    expect(screen.queryByText(/可能重複/)).not.toBeInTheDocument();
  });

  it("removes the card at its index and drops it from the list", async () => {
    const user = userEvent.setup();
    setup([card({ title: "甲" }), card({ title: "乙" })]);
    await user.click(screen.getByRole("button", { name: "移除「乙」" }));
    expect(removeDraftCardAction).toHaveBeenCalledWith("d1", 1);
    await vi.waitFor(() =>
      expect(screen.getAllByLabelText("標題")).toHaveLength(1),
    );
    expect(screen.getByLabelText("標題")).toHaveValue("甲");
  });

  it("sends the edited title on confirm", async () => {
    const user = userEvent.setup();
    setup([card({ notes: "附程式碼" })]);
    await user.clear(screen.getByLabelText("標題"));
    await user.type(screen.getByLabelText("標題"), "作業二");
    await user.selectOptions(screen.getByLabelText("課程"), "c2");
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    expect(confirmItemDraftAction).toHaveBeenCalledWith({
      draftId: "d1",
      items: [
        {
          kind: "assignment",
          title: "作業二",
          courseId: "c2",
          due: DUE,
          notes: "附程式碼",
        },
      ],
    });
  });

  it("sends an edited due as a UTC instant", async () => {
    const user = userEvent.setup();
    setup([card()]);
    await user.clear(due("時間"));
    await user.type(due("時間"), "08:30");
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    const arg = vi.mocked(confirmItemDraftAction).mock.calls[0]![0] as {
      items: Array<{ due: string }>;
    };
    expect(arg.items[0]!.due).toBe("2026-11-20T00:30:00.000Z");
  });

  it("sends a class cancellation as a skip by default", async () => {
    const user = userEvent.setup();
    setup([
      card({
        title: "統計學停課",
        cancelsClass: true,
        skipSessionId: "s1",
        due: "2026-11-18T01:00:00.000Z",
      }),
    ]);
    expect(screen.getByLabelText("標記停課")).toBeChecked();
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    expect(confirmItemDraftAction).toHaveBeenCalledWith({
      draftId: "d1",
      items: [
        expect.objectContaining({
          skipSessionId: "s1",
          skipDate: "2026-11-18",
        }),
      ],
    });
  });

  it("turns a cancellation into a normal item when the toggle is off", async () => {
    const user = userEvent.setup();
    setup([
      card({
        cancelsClass: true,
        skipSessionId: "s1",
        due: "2026-11-18T01:00:00.000Z",
      }),
    ]);
    await user.click(screen.getByLabelText("標記停課"));
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    const arg = vi.mocked(confirmItemDraftAction).mock.calls[0]![0] as {
      items: Array<Record<string, unknown>>;
    };
    expect(arg.items[0]).not.toHaveProperty("skipSessionId");
    expect(arg.items[0]).not.toHaveProperty("skipDate");
  });

  it("offers no toggle without a matched session", () => {
    setup([card({ cancelsClass: true, skipSessionId: null })]);
    expect(screen.queryByLabelText("標記停課")).not.toBeInTheDocument();
  });

  it("blocks a bad card and shows the error on that card", async () => {
    const user = userEvent.setup();
    setup([card({ title: "甲" }), card({ title: "乙" })]);
    await user.clear(screen.getAllByLabelText("標題")[1]!);
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    expect(confirmItemDraftAction).not.toHaveBeenCalled();
    const cards = screen.getAllByRole("listitem");
    expect(within(cards[0]!).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(cards[1]!).getByRole("alert")).toHaveTextContent(
      "標題需為 1–120 個字",
    );
  });

  it("shows a server refusal and keeps the cards", async () => {
    const user = userEvent.setup();
    vi.mocked(confirmItemDraftAction).mockResolvedValue({
      ok: false,
      error: "這份草稿已經處理過了",
    });
    setup([card()]);
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "這份草稿已經處理過了",
    );
    expect(screen.getByLabelText("標題")).toBeInTheDocument();
  });

  it("discards the draft", async () => {
    const user = userEvent.setup();
    setup([card()]);
    await user.click(screen.getByRole("button", { name: "捨棄" }));
    expect(discardDraftAction).toHaveBeenCalledWith("d1");
  });

  it("keeps the source collapsed under 原文", () => {
    setup([card()], { hasSource: true, sourceText: "下週三交作業" });
    const summary = screen.getByText("原文");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("下週三交作業")).toBeInTheDocument();
  });

  it("shows no 原文 without a source", () => {
    setup([card()]);
    expect(screen.queryByText("原文")).toBeNull();
  });

  it("names the agent as the source, with no 原文", () => {
    setup([card()], { hasSource: false, sourceText: null, fromAgent: true });
    expect(screen.getByText("來源：AI 代理")).toBeInTheDocument();
    expect(screen.queryByText("原文")).toBeNull();
  });

  it("shows no agent source for a captured draft", () => {
    setup([card()]);
    expect(screen.queryByText("來源：AI 代理")).toBeNull();
  });

  it("passes the agent's estimate on when confirming", async () => {
    const user = userEvent.setup();
    setup([card({ estimateMinutes: 90 })]);
    await user.click(screen.getByRole("button", { name: "加入待安排" }));
    expect(confirmItemDraftAction).toHaveBeenCalledWith({
      draftId: "d1",
      items: [expect.objectContaining({ estimateMinutes: 90 })],
    });
  });

  it("loads an image source only when 原文 is opened", async () => {
    const user = userEvent.setup();
    setup([card()], { hasSource: true, sourceText: null });
    expect(screen.queryByAltText("原文截圖")).toBeNull();
    await user.click(screen.getByText("原文"));
    expect(await screen.findByAltText("原文截圖")).toHaveAttribute(
      "src",
      "/api/drafts/d1/source",
    );
  });
});
