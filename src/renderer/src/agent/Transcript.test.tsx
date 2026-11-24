import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AssistantView,
  ChatItem,
  ToolStepView,
} from "../../../shared/agent";
import { formatCost, Transcript } from "./Transcript";

const step = (patch: Partial<ToolStepView>): ToolStepView => ({
  id: "t1",
  tool: "read",
  summary: "微積分\\教材\\ch1.md",
  status: "done",
  output: "第一章內容",
  change: null,
  ...patch,
});

const assistant = (
  id: string,
  parts: AssistantView["parts"],
  patch: Partial<AssistantView> = {},
): ChatItem => ({
  role: "assistant",
  id,
  parts,
  error: null,
  stopped: false,
  ...patch,
});

function setup(
  items: ChatItem[],
  extra: Partial<Parameters<typeof Transcript>[0]> = {},
) {
  const onEdit = vi
    .fn<(id: string, text: string) => Promise<boolean>>()
    .mockResolvedValue(true);
  const onShowBranch = vi.fn();
  const onOpenAttachment = vi.fn();
  render(
    <Transcript
      items={items}
      live={null}
      running={false}
      costUsd={0}
      onEdit={onEdit}
      onShowBranch={onShowBranch}
      onOpenAttachment={onOpenAttachment}
      onRestoreFiles={() => Promise.resolve(null)}
      {...extra}
    />,
  );
  return { onEdit, onShowBranch, onOpenAttachment };
}

test("text keeps its line breaks and fenced blocks are code", () => {
  setup([
    assistant("a1", [
      { type: "text", text: "第一行\n第二行\n```py\nprint(1)\n```\n結尾" },
    ]),
  ]);
  expect(screen.getByText(/第一行/)).toHaveClass("whitespace-pre-line");
  const code = screen.getByText("print(1)");
  expect(code.closest("pre")).not.toBeNull();
  expect(screen.getByText("結尾")).toBeInTheDocument();
});

test("a running tool shows its label and summary; thinking is folded", () => {
  setup(
    [
      assistant("a1", [
        { type: "thinking", text: "先想一想" },
        { type: "tool", step: step({ status: "running" }) },
      ]),
    ],
    { running: true },
  );
  expect(screen.getByText("讀取")).toBeInTheDocument();
  expect(screen.getByText("微積分\\教材\\ch1.md")).toBeInTheDocument();
  expect(screen.getByRole("status", { name: "進行中" })).toBeInTheDocument();
  expect(screen.getByText("思考過程")).toBeInTheDocument();
  expect(screen.getByText("先想一想").closest("details")).not.toHaveAttribute(
    "open",
  );
});

test("the live reply continues the last assistant item", () => {
  setup([assistant("a1", [{ type: "text", text: "前面" }])], {
    live: {
      id: "live",
      parts: [{ type: "thinking", text: "後面" }],
      error: null,
      stopped: false,
    },
    running: true,
  });
  expect(screen.getByText("前面")).toBeInTheDocument();
  expect(screen.getByText("思考中…")).toBeInTheDocument();
});

test("an opened edit step shows removed and added lines", async () => {
  setup([
    assistant("a1", [
      {
        type: "tool",
        step: step({
          tool: "edit",
          summary: "a.md",
          change: { path: "a.md", before: "舊\n同", after: "新\n同" },
        }),
      },
    ]),
  ]);
  await userEvent.click(screen.getByRole("button", { name: /修改/ }));
  expect(screen.getByText("舊")).toHaveClass("text-danger");
  expect(screen.getByText("新")).toHaveClass("text-green-800");
  expect(screen.getByText("同")).not.toHaveClass("text-danger");
});

test("an opened step without a change shows its output", async () => {
  setup([
    assistant("a1", [{ type: "tool", step: step({ tool: "powershell" }) }]),
  ]);
  await userEvent.click(screen.getByRole("button", { name: /PowerShell/ }));
  expect(screen.getByText("第一章內容")).toBeInTheDocument();
});

test("an assistant error shows in red", () => {
  setup([assistant("a1", [], { error: "API 金鑰無效，請到設定檢查" })]);
  expect(screen.getByRole("alert")).toHaveTextContent("API 金鑰無效");
});

test("編輯 changes the text and sends it with the message id", async () => {
  const { onEdit } = setup([
    { role: "user", id: "u1", text: "原來的", attachments: [], branch: null },
  ]);
  await userEvent.click(screen.getByRole("button", { name: "編輯" }));
  const box = screen.getByLabelText("編輯訊息");
  await userEvent.clear(box);
  await userEvent.type(box, "改過的");
  await userEvent.click(screen.getByRole("button", { name: "送出" }));
  expect(onEdit).toHaveBeenCalledWith("u1", "改過的");
  expect(screen.queryByLabelText("編輯訊息")).toBeNull();
});

test("an edit that fails keeps the edited text in the box", async () => {
  const { onEdit } = setup([
    { role: "user", id: "u1", text: "原來的", attachments: [], branch: null },
  ]);
  onEdit.mockResolvedValue(false);
  await userEvent.click(screen.getByRole("button", { name: "編輯" }));
  const box = screen.getByLabelText("編輯訊息");
  await userEvent.clear(box);
  await userEvent.type(box, "改過的");
  await userEvent.click(screen.getByRole("button", { name: "送出" }));
  expect(onEdit).toHaveBeenCalledWith("u1", "改過的");
  expect(screen.getByLabelText("編輯訊息")).toHaveValue("改過的");
});

test("取消 leaves the message as it was; 編輯 is hidden while running", async () => {
  const items: ChatItem[] = [
    { role: "user", id: "u1", text: "原來的", attachments: [], branch: null },
  ];
  const { onEdit } = setup(items);
  await userEvent.click(screen.getByRole("button", { name: "編輯" }));
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(onEdit).not.toHaveBeenCalled();
  expect(screen.getByText("原來的")).toBeInTheDocument();
});

test("編輯 is hidden while the AI works", () => {
  setup(
    [{ role: "user", id: "u1", text: "嗨", attachments: [], branch: null }],
    {
      running: true,
    },
  );
  expect(screen.queryByRole("button", { name: "編輯" })).toBeNull();
});

test("‹ › flip to the neighbouring version and stop at the ends", async () => {
  const user = (index: number): ChatItem => ({
    role: "user",
    id: "u" + index,
    text: "版本",
    attachments: [],
    branch: { index, count: 3, ids: ["u0", "u1", "u2"] },
  });
  const { onShowBranch } = setup([user(1)]);
  expect(screen.getByText("2/3")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "上一個版本" }));
  expect(onShowBranch).toHaveBeenLastCalledWith("u0");
  await userEvent.click(screen.getByRole("button", { name: "下一個版本" }));
  expect(onShowBranch).toHaveBeenLastCalledWith("u2");
});

test("the arrows are disabled at the first and last version", () => {
  const first: ChatItem = {
    role: "user",
    id: "u0",
    text: "甲",
    attachments: [],
    branch: { index: 0, count: 2, ids: ["u0", "u1"] },
  };
  setup([first]);
  expect(screen.getByRole("button", { name: "上一個版本" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "下一個版本" })).toBeEnabled();
});

test("the cost is shown in dollars, under a cent as < US$0.01", () => {
  expect(formatCost(0.004)).toBe("< US$0.01");
  expect(formatCost(0.0312)).toBe("US$0.03");
  setup([], { costUsd: 0.0312 });
  expect(screen.getByText("本段對話 US$0.03")).toBeInTheDocument();
});

test("an app tool step shows its Chinese name and the result line", () => {
  setup([
    assistant("a1", [
      {
        type: "tool",
        step: step({
          tool: "add_event",
          summary: "已新增行程「打工」11/25 14:00–16:00",
          output: "已新增行程「打工」11/25 14:00–16:00",
        }),
      },
    ]),
  ]);
  expect(screen.getByText("新增行程")).toBeInTheDocument();
  expect(
    screen.getByText("已新增行程「打工」11/25 14:00–16:00"),
  ).toBeInTheDocument();
});

test("an assistant reply is formatted as markdown; the student's text is not", () => {
  setup([
    {
      role: "user",
      id: "u1",
      text: "我想 **不要** 粗體",
      attachments: [],
      branch: null,
    },
    assistant("a1", [{ type: "text", text: "這是 **粗體** 字" }]),
  ]);
  expect(screen.getByText("粗體").tagName).toBe("STRONG");
  expect(screen.getByText(/我想 \*\*不要\*\* 粗體/)).toBeInTheDocument();
});

test("the live reply is formatted too", () => {
  setup([], {
    live: {
      id: "l1",
      parts: [{ type: "text", text: "## 標題\n\n| a | b" }],
      error: null,
      stopped: false,
    },
    running: true,
  });
  expect(screen.getByRole("heading", { name: "標題" })).toBeInTheDocument();
});

test("sources show under the reply text, and a notice is a quiet line, not an alert", () => {
  setup([
    assistant("a1", [
      {
        type: "notice",
        text: "這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答",
      },
      { type: "text", text: "答案" },
      {
        type: "sources",
        sources: [{ title: "mol.gov.tw", uri: "https://g.example/r/1" }],
      },
    ]),
  ]);
  const answer = screen.getByText("答案");
  const label = screen.getByText("來源");
  expect(
    answer.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole("link", { name: "mol.gov.tw" })).toBeVisible();
  expect(
    screen.getByText("這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答"),
  ).not.toHaveAttribute("role", "alert");
  expect(screen.queryByRole("alert")).toBeNull();
});

describe("attachments", () => {
  const withFiles = (text: string): ChatItem => ({
    role: "user",
    id: "u1",
    text,
    branch: null,
    attachments: [
      {
        path: "C:/a/截圖.png",
        name: "截圖.png",
        isImage: true,
        missing: false,
        thumbnail: "data:image/png;base64,T",
      },
      {
        path: "C:/a/題目.pdf",
        name: "題目.pdf",
        isImage: false,
        missing: false,
      },
      {
        path: "C:/a/不見了.docx",
        name: "不見了.docx",
        isImage: false,
        missing: true,
      },
    ],
  });

  test("a message shows its files as chips; an image shows its thumbnail", () => {
    setup([withFiles("看一下")]);
    expect(screen.getByText("看一下")).toBeInTheDocument();
    expect(screen.getByText("題目.pdf")).toBeInTheDocument();
    expect(
      document.querySelector("img[src='data:image/png;base64,T']"),
    ).not.toBeNull();
  });

  test("clicking a chip opens that file of that message", async () => {
    const { onOpenAttachment } = setup([withFiles("看一下")]);
    await userEvent.click(screen.getByRole("button", { name: /題目.pdf/ }));
    expect(onOpenAttachment).toHaveBeenCalledWith("u1", "C:/a/題目.pdf");
  });

  test("a file that is gone is greyed, says so and cannot be opened", async () => {
    const { onOpenAttachment } = setup([withFiles("看一下")]);
    const chip = screen.getByRole("button", { name: /不見了.docx/ });
    expect(chip).toHaveTextContent("檔案已不在");
    expect(chip).toBeDisabled();
    await userEvent.click(chip);
    expect(onOpenAttachment).not.toHaveBeenCalled();
  });

  test("a message with files and no text has no empty bubble", () => {
    setup([withFiles("")]);
    expect(screen.getByText("題目.pdf")).toBeInTheDocument();
    expect(document.querySelector(".bg-paper")).toBeNull();
  });

  test("編輯 keeps the files and may leave the text empty", async () => {
    const { onEdit } = setup([withFiles("看一下")]);
    await userEvent.click(screen.getByRole("button", { name: "編輯" }));
    expect(screen.getByText("題目.pdf")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("編輯訊息"));
    await userEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(onEdit).toHaveBeenCalledWith("u1", "");
  });

  test("編輯 without files still needs text", async () => {
    setup([
      { role: "user", id: "u1", text: "嗨", attachments: [], branch: null },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "編輯" }));
    await userEvent.clear(screen.getByLabelText("編輯訊息"));
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
  });
});
