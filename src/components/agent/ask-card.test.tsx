import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEntry } from "@/lib/desktop-bridge";
import { AskCard } from "./ask-card";

type Ask = Extract<AgentEntry, { type: "ask" }>;

const command = (over: Partial<Ask> = {}): Ask =>
  ({
    type: "ask",
    id: "e3",
    kind: "command",
    command: "python main.py",
    folder: "C:\\Users\\王小明\\Documents\\AI日曆工作區",
    description: "執行報告的程式",
    answer: null,
    ...over,
  }) as Ask;

const save = (over: Partial<Ask> = {}): Ask =>
  ({
    type: "ask",
    id: "e4",
    kind: "save",
    file: "報告.md",
    folder: "C:\\Users\\王小明\\Desktop",
    answer: null,
    ...over,
  }) as Ask;

const OUTCOME =
  "允許後，這個指令可以改動你電腦上的檔案，也能連上網路。不確定的話選「拒絕」，AI 代理會改用別的方法。";

describe("AskCard (command)", () => {
  it("heading and outcome, and the description line only when given", () => {
    const { unmount } = render(
      <AskCard entry={command()} onAnswer={vi.fn()} />,
    );
    expect(
      screen.getByRole("heading", { name: "AI 代理想執行一個指令" }),
    ).toBeInTheDocument();
    const description = screen.getByText("AI 代理的說明：執行報告的程式");
    const outcome = screen.getByText(OUTCOME);
    expect(
      description.compareDocumentPosition(outcome) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    unmount();
    render(
      <AskCard entry={command({ description: null })} onAnswer={vi.fn()} />,
    );
    expect(screen.queryByText(/AI 代理的說明/)).toBeNull();
    expect(screen.getByText(OUTCOME)).toBeInTheDocument();
  });

  it("詳細 starts closed and holds the command and 執行位置", async () => {
    const { container } = render(
      <AskCard entry={command()} onAnswer={vi.fn()} />,
    );
    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")).toHaveTextContent("詳細");
    await userEvent.click(screen.getByText("詳細"));
    expect(details.open).toBe(true);
    expect(details).toHaveTextContent("python main.py");
    expect(details).toHaveTextContent(
      "執行位置：C:\\Users\\王小明\\Documents\\AI日曆工作區",
    );
  });

  it("focuses 拒絕", () => {
    render(<AskCard entry={command()} onAnswer={vi.fn()} />);
    expect(screen.getByRole("button", { name: "拒絕" })).toHaveFocus();
  });

  it.each([
    ["允許執行", true, "已允許"],
    ["拒絕", false, "已拒絕"],
  ] as const)(
    "%s calls answer(id, %s) once, then shows %s",
    async (button, allow, after) => {
      const onAnswer = vi.fn(() => Promise.resolve({ ok: true }));
      render(<AskCard entry={command()} onAnswer={onAnswer} />);
      await userEvent.click(screen.getByRole("button", { name: button }));
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith("e3", allow);
      expect(screen.getByText(after)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "允許執行" })).toBeNull();
      expect(screen.queryByRole("button", { name: "拒絕" })).toBeNull();
    },
  );

  it("an answered ask shows its answer and no buttons", () => {
    render(
      <AskCard entry={command({ answer: "refused" })} onAnswer={vi.fn()} />,
    );
    expect(screen.getByText("已拒絕")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("AskCard (save)", () => {
  it("shows the save heading and outcome, focused on 拒絕", () => {
    render(<AskCard entry={save()} onAnswer={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "AI 代理想存一個檔案" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("要把「報告.md」存到「C:\\Users\\王小明\\Desktop」嗎？"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "拒絕" })).toHaveFocus();
  });

  it.each([
    ["儲存", true, "已儲存"],
    ["拒絕", false, "已拒絕"],
  ] as const)("%s → answer(id, %s), then %s", async (button, allow, after) => {
    const onAnswer = vi.fn(() => Promise.resolve({ ok: true }));
    render(<AskCard entry={save()} onAnswer={onAnswer} />);
    await userEvent.click(screen.getByRole("button", { name: button }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith("e4", allow);
    expect(screen.getByText(after)).toBeInTheDocument();
  });

  it("an allowed save shows 已儲存", () => {
    render(<AskCard entry={save({ answer: "allowed" })} onAnswer={vi.fn()} />);
    expect(screen.getByText("已儲存")).toBeInTheDocument();
  });
});
