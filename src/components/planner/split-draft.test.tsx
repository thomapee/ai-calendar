import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  confirmSplitDraftAction,
  discardDraftAction,
  splitItemAction,
} from "@/app/actions/capture";
import { SplitButton, SplitDraft } from "./split-draft";

vi.mock("@/app/actions/capture");

const DRAFT = {
  id: "d1",
  steps: [
    { title: "找資料", minutes: 60 },
    { title: "寫初稿", minutes: 90 },
    { title: "繳交", minutes: 10 },
  ],
};

describe("SplitDraft", () => {
  beforeEach(() => {
    vi.mocked(confirmSplitDraftAction).mockResolvedValue({ ok: true, data: 3 });
    vi.mocked(discardDraftAction).mockResolvedValue({
      ok: true,
      data: undefined,
    });
  });

  it("sends the edited steps", async () => {
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    const title = screen.getByLabelText("步驟 1 名稱");
    await user.clear(title);
    await user.type(title, "讀文獻");
    const minutes = screen.getByLabelText("步驟 2 分鐘");
    await user.clear(minutes);
    await user.type(minutes, "45");
    await user.click(screen.getByRole("button", { name: "移除步驟 3" }));
    await user.click(screen.getByRole("button", { name: "加入步驟" }));
    expect(confirmSplitDraftAction).toHaveBeenCalledWith({
      draftId: "d1",
      steps: [
        { title: "讀文獻", minutes: 60 },
        { title: "寫初稿", minutes: 45 },
      ],
    });
  });

  it("confirms with 加入步驟 and has no 加入待安排 or add-row button", () => {
    render(<SplitDraft draft={DRAFT} />);
    expect(screen.getByRole("button", { name: "加入步驟" })).toHaveAttribute(
      "type",
      "submit",
    );
    expect(screen.queryByRole("button", { name: "加入待安排" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "加入步驟" })).toHaveLength(1);
  });

  it("refuses to send fewer than 2 steps", async () => {
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    await user.click(screen.getByRole("button", { name: "移除步驟 3" }));
    await user.click(screen.getByRole("button", { name: "移除步驟 2" }));
    await user.click(screen.getByRole("button", { name: "加入步驟" }));
    expect(screen.getByRole("alert")).toHaveTextContent("至少需要 2 個步驟");
    expect(confirmSplitDraftAction).not.toHaveBeenCalled();
  });

  it("shows the server error", async () => {
    vi.mocked(confirmSplitDraftAction).mockResolvedValue({
      ok: false,
      error: "這張卡片已經處理過了",
    });
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    await user.click(screen.getByRole("button", { name: "加入步驟" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "這張卡片已經處理過了",
    );
  });

  it("discards the draft", async () => {
    const user = userEvent.setup();
    render(<SplitDraft draft={DRAFT} />);
    await user.click(screen.getByRole("button", { name: "捨棄" }));
    expect(discardDraftAction).toHaveBeenCalledWith("d1");
  });
});

describe("SplitButton", () => {
  it("shows AI 讀取中… while the call runs", async () => {
    let resolve: (
      v: Awaited<ReturnType<typeof splitItemAction>>,
    ) => void = () => {};
    vi.mocked(splitItemAction).mockReturnValue(
      new Promise((r) => (resolve = r)),
    );
    const user = userEvent.setup();
    render(<SplitButton itemId="i1" />);
    await user.click(screen.getByRole("button", { name: "拆一下" }));
    expect(await screen.findByText("AI 讀取中…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "拆一下" })).toBeDisabled();
    resolve({ ok: true, data: null });
    await vi.waitFor(() =>
      expect(screen.queryByText("AI 讀取中…")).not.toBeInTheDocument(),
    );
    expect(splitItemAction).toHaveBeenCalledWith("i1");
  });

  it("shows a retryable failure with 重試", async () => {
    vi.mocked(splitItemAction)
      .mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        error: "AI 暫時無法回應，請稍後再試",
        retryable: true,
      })
      .mockResolvedValueOnce({ ok: true, data: null });
    const user = userEvent.setup();
    render(<SplitButton itemId="i1" />);
    await user.click(screen.getByRole("button", { name: "拆一下" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "AI 暫時無法回應",
    );
    await user.click(screen.getByRole("button", { name: "重試" }));
    expect(splitItemAction).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });

  it("links to /settings without a key and offers no retry", async () => {
    vi.mocked(splitItemAction).mockResolvedValue({
      ok: false,
      code: "no_key",
      error: "尚未設定 DeepSeek API 金鑰",
      retryable: false,
    });
    const user = userEvent.setup();
    render(<SplitButton itemId="i1" />);
    await user.click(screen.getByRole("button", { name: "拆一下" }));
    expect(
      await screen.findByRole("link", { name: "前往設定" }),
    ).toHaveAttribute("href", "/settings");
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });
});
