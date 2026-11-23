import { act, render, screen, waitFor } from "@testing-library/react";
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
