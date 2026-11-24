import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent, AgentView } from "../../../shared/agent";
import type { Api } from "../../../shared/api";
import { App } from "../App";
import { emptyAgentView, fakeApi } from "../test-api";
import { testState } from "../test-state";
import { AgentPanel } from "./index";

const ok = { ok: true as const, value: undefined };
const idle = {
  data: testState().data,
  context: {},
  onClearContext: vi.fn(),
  handover: null,
  onHandover: vi.fn(),
};

function setup(overrides: Partial<Api> = {}) {
  let emit: (e: AgentEvent) => void = () => {};
  window.api = fakeApi(testState(), {
    onAgent: (cb) => {
      emit = cb;
      return () => {};
    },
    ...overrides,
  });
  return { emit: (e: AgentEvent) => act(() => emit(e)) };
}

const view = (patch: Partial<AgentView>): AgentView => ({
  ...emptyAgentView,
  ...patch,
});

test("the AI toggle shows and hides the panel on both pages, and the 作業 panel returns", async () => {
  setup();
  render(<App />);
  const toggle = await screen.findByRole("button", { name: "AI" });
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("heading", { name: "作業" })).toBeInTheDocument();

  await userEvent.click(toggle);
  expect(
    await screen.findByRole("complementary", { name: "AI" }),
  ).toBeVisible();
  expect(screen.queryByRole("heading", { name: "作業" })).toBeNull();

  // The panel stays open on the 課程 page.
  await userEvent.click(screen.getByRole("button", { name: "課程" }));
  expect(
    await screen.findByRole("complementary", { name: "AI" }),
  ).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "AI" }));
  expect(screen.queryByRole("complementary", { name: "AI" })).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "週曆" }));
  expect(screen.getByRole("heading", { name: "作業" })).toBeInTheDocument();
});

test("an empty conversation suggests what to hand over", async () => {
  setup();
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  expect(
    await screen.findByText("交給 AI 的事，例如：讀第1章教材整理重點"),
  ).toBeInTheDocument();
});

test("sending calls agentSend and shows a refusal under the composer", async () => {
  const agentSend = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, error: "請先到 設定 → AI 貼上金鑰" });
  setup({ agentSend });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await userEvent.type(
    await screen.findByLabelText("給 AI 的訊息"),
    "嗨{Enter}",
  );
  expect(agentSend).toHaveBeenCalledWith("嗨");
  expect(await screen.findByRole("alert")).toHaveTextContent("請先到 設定");
});

test("停止 shows while running and calls agentStop", async () => {
  const agentStop = vi.fn(() => Promise.resolve(ok));
  setup({
    agentStop,
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ running: true }) }),
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await userEvent.click(await screen.findByRole("button", { name: "停止" }));
  expect(agentStop).toHaveBeenCalled();
});

test("a view event re-renders the panel", async () => {
  const { emit } = setup();
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  await screen.findByRole("button", { name: /新對話/ });
  emit({
    type: "view",
    view: view({
      title: "整理重點",
      items: [
        { role: "user", id: "u1", text: "你好", attachments: [], branch: null },
      ],
    }),
  });
  expect(screen.getByText("你好")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /整理重點/ })).toBeInTheDocument();
});

test("the menu lists conversations when opened and 新對話 calls agentNew", async () => {
  const agentNew = vi.fn(() => Promise.resolve(ok));
  const agentOpen = vi.fn(() => Promise.resolve(ok));
  const agentConversations = vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      value: [{ id: "c1", title: "微積分作業", modified: "2026-11-22" }],
    }),
  );
  setup({ agentNew, agentOpen, agentConversations });
  const onClearContext = vi.fn();
  render(
    <AgentPanel
      onOpenSettings={vi.fn()}
      {...idle}
      onClearContext={onClearContext}
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: /新對話/ }));
  expect(agentConversations).toHaveBeenCalled();
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "微積分作業" }),
  );
  expect(agentOpen).toHaveBeenCalledWith("c1");
  // Another conversation is about something else: the chips go.
  expect(onClearContext).toHaveBeenCalledWith("assignmentId");
  expect(onClearContext).toHaveBeenCalledWith("range");

  await userEvent.click(screen.getByRole("button", { name: /新對話/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "新對話" }));
  expect(agentNew).toHaveBeenCalled();
});

test("the menu is disabled while the AI works", async () => {
  setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ running: true }) }),
  });
  render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
  expect(await screen.findByRole("button", { name: /新對話/ })).toBeDisabled();
});

test("without a key the panel links to 設定", async () => {
  const onOpenSettings = vi.fn();
  setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ hasKey: false }) }),
  });
  render(<AgentPanel onOpenSettings={onOpenSettings} {...idle} />);
  expect(
    await screen.findByText("還沒有 Google Gemini 的 API 金鑰"),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "前往設定" }));
  expect(onOpenSettings).toHaveBeenCalled();
});

test("前往設定 opens 設定 and 返回 comes back to the same page", async () => {
  setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ hasKey: false }) }),
  });
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "課程" }));
  await userEvent.click(screen.getByRole("button", { name: "AI" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "前往設定" }),
  );
  expect(screen.getByRole("heading", { name: "設定" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "← 返回" }));
  expect(screen.getByRole("button", { name: "課程" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

const waiting = (mode: "send" | "draft") => ({
  text: "這週三下午打工",
  mode,
  id: 1,
});

test("without a key a handed-over message to send becomes a draft and is not sent", async () => {
  const agentSend = vi.fn(() => Promise.resolve(ok));
  const onHandover = vi.fn();
  setup({
    agentSend,
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ hasKey: false }) }),
  });
  render(
    <AgentPanel
      onOpenSettings={vi.fn()}
      {...idle}
      handover={waiting("send")}
      onHandover={onHandover}
    />,
  );
  await screen.findByText("還沒有 Google Gemini 的 API 金鑰");
  expect(onHandover).toHaveBeenCalledWith(waiting("draft"));
  expect(agentSend).not.toHaveBeenCalled();
});

test("a drafted hand-over lands in the box unsent once there is a key, and is cleared", async () => {
  const agentSend = vi.fn(() => Promise.resolve(ok));
  const onHandover = vi.fn();
  const { emit } = setup({
    agentSend,
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ hasKey: false }) }),
  });
  render(
    <AgentPanel
      onOpenSettings={vi.fn()}
      {...idle}
      handover={waiting("draft")}
      onHandover={onHandover}
    />,
  );
  await screen.findByText("還沒有 Google Gemini 的 API 金鑰");
  expect(onHandover).not.toHaveBeenCalled();

  emit({ type: "view", view: view({ hasKey: true }) });
  const box = await screen.findByLabelText("給 AI 的訊息");
  expect(box).toHaveValue("這週三下午打工");
  expect(box).toHaveFocus();
  expect(onHandover).toHaveBeenCalledWith(null);
  expect(agentSend).not.toHaveBeenCalled();
});

test("with a key a handed-over message is sent and cleared, not drafted", async () => {
  const agentSend = vi.fn(() => Promise.resolve(ok));
  const onHandover = vi.fn();
  setup({ agentSend });
  render(
    <AgentPanel
      onOpenSettings={vi.fn()}
      {...idle}
      handover={{ text: "嗨", mode: "send", id: 1 }}
      onHandover={onHandover}
    />,
  );
  await waitFor(() => expect(agentSend).toHaveBeenCalledWith("嗨"));
  expect(onHandover).toHaveBeenCalledWith(null);
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveValue("");
});

describe("attachments", () => {
  const where = { pathForFile: (f: File) => `C:/dropped/${f.name}` };
  const dropped = (...files: File[]) => ({
    dataTransfer: { files, types: ["Files"] },
  });

  test("a file dropped on the panel becomes a chip, goes with the message and the chip clears", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    setup({ agentSend, ...where });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "題目.pdf")));
    expect(screen.getByText("題目.pdf")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "整理{Enter}");
    expect(agentSend).toHaveBeenCalledWith("整理", undefined, [
      "C:/dropped/題目.pdf",
    ]);
    await waitFor(() => expect(screen.queryByText("題目.pdf")).toBeNull());
  });

  test("an attachment goes with what the student is looking at, and can be sent alone", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    setup({ agentSend, ...where });
    render(
      <AgentPanel
        onOpenSettings={vi.fn()}
        {...idle}
        context={{
          range: { date: "2026-11-25", start: "14:00", end: "16:00" },
        }}
      />,
    );
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    await userEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(agentSend).toHaveBeenCalledWith(
      "",
      { range: { date: "2026-11-25", start: "14:00", end: "16:00" } },
      ["C:/dropped/a.pdf"],
    );
  });

  test("pasted data without a path is saved first and the saved path is sent", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    const agentSaveAttachment = vi.fn(() =>
      Promise.resolve({ ok: true as const, value: "C:/app/截圖-1.png" }),
    );
    setup({
      agentSend,
      agentSaveAttachment,
      pathForFile: () => "",
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const box = await screen.findByLabelText("給 AI 的訊息");
    fireEvent.paste(box, {
      clipboardData: {
        getData: () => "",
        files: [new File(["pixels"], "image.png", { type: "image/png" })],
      },
    });
    await userEvent.type(box, "這是什麼{Enter}");
    await waitFor(() => expect(agentSend).toHaveBeenCalled());
    expect(agentSaveAttachment).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      "image.png",
    );
    expect(agentSend).toHaveBeenCalledWith("這是什麼", undefined, [
      "C:/app/截圖-1.png",
    ]);
  });

  test("a failed save keeps the message and its chips and says why", async () => {
    const agentSend = vi.fn(() => Promise.resolve(ok));
    setup({
      agentSend,
      pathForFile: () => "",
      agentSaveAttachment: () =>
        Promise.resolve({ ok: false as const, error: "存不下" }),
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const box = await screen.findByLabelText("給 AI 的訊息");
    fireEvent.paste(box, {
      clipboardData: {
        files: [new File(["p"], "image.png")],
        getData: () => "",
      },
    });
    await userEvent.type(box, "嗨{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("存不下");
    expect(agentSend).not.toHaveBeenCalled();
    expect(screen.getByText("image.png")).toBeInTheDocument();
    expect(box).toHaveValue("嗨");
  });

  test("more than 10 files show a toast and only 10 are kept", async () => {
    setup();
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    const many = Array.from(
      { length: 11 },
      (_, i) => new File(["x"], `f${i}.pdf`),
    );
    fireEvent.drop(panel, dropped(...many));
    expect(screen.getByRole("status")).toHaveTextContent("最多附上 10 個檔案");
    expect(screen.getByText("f9.pdf")).toBeInTheDocument();
    expect(screen.queryByText("f10.pdf")).toBeNull();
  });

  test("the same file is attached once", async () => {
    setup();
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    expect(screen.getAllByText("a.pdf")).toHaveLength(1);
  });

  test("a chip can be removed before sending", async () => {
    setup();
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    await userEvent.click(screen.getByRole("button", { name: "移除 a.pdf" }));
    expect(screen.queryByText("a.pdf")).toBeNull();
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
  });

  test("opening a chip in the chat asks main to open that message's file", async () => {
    const agentOpenAttachment = vi.fn(() => Promise.resolve(ok));
    setup({
      agentOpenAttachment,
      agentView: () =>
        Promise.resolve({
          ok: true as const,
          value: view({
            items: [
              {
                role: "user",
                id: "u1",
                text: "看",
                branch: null,
                attachments: [
                  {
                    path: "C:/a/題目.pdf",
                    name: "題目.pdf",
                    isImage: false,
                    missing: false,
                  },
                ],
              },
            ],
          }),
        }),
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    await userEvent.click(
      await screen.findByRole("button", { name: /題目.pdf/ }),
    );
    expect(agentOpenAttachment).toHaveBeenCalledWith("u1", "C:/a/題目.pdf");
  });

  test("dropping files is ignored while there is no key", async () => {
    setup({
      agentView: () =>
        Promise.resolve({ ok: true as const, value: view({ hasKey: false }) }),
    });
    render(<AgentPanel onOpenSettings={vi.fn()} {...idle} />);
    const panel = await screen.findByRole("complementary", { name: "AI" });
    fireEvent.drop(panel, dropped(new File(["x"], "a.pdf")));
    expect(screen.queryByText("a.pdf")).toBeNull();
  });
});
