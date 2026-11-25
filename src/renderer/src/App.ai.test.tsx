import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent, AgentView } from "../../shared/agent";
import type { Api, AppState } from "../../shared/api";
import { App } from "./App";
import { emptyAgentView, fakeApi } from "./test-api";
import { testState } from "./test-state";
import { localToday } from "../../shared/calendar";

const ok = { ok: true as const, value: undefined };
const SPLIT = "把這份作業拆成步驟，每步估計需要的時間";

const state = testState({
  courses: [{ id: "c1", name: "微積分", color: "#4f7cff", folder: "微積分" }],
  assignments: [
    {
      id: "a1",
      courseId: "c1",
      title: "期中報告",
      due: null,
      description: "",
      status: "未完成",
      folder: "作業\\期中報告",
      steps: [],
    },
  ],
});

const view = (patch: Partial<AgentView>): AgentView => ({
  ...emptyAgentView,
  ...patch,
});

function setup(overrides: Partial<Api> = {}) {
  // App, the panel and file lists each listen.
  const listeners = new Set<(e: AgentEvent) => void>();
  const emit = (e: AgentEvent) => listeners.forEach((cb) => cb(e));
  let emitState: (s: AppState) => void = () => {};
  const agentSend = vi.fn(() => Promise.resolve(ok));
  const agentNew = vi.fn(() => Promise.resolve(ok));
  window.api = fakeApi(state, {
    onAgent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onState: (cb) => {
      emitState = cb;
      return () => {};
    },
    agentSend,
    agentNew,
    ...overrides,
  });
  return {
    agentSend,
    agentNew,
    emit: (e: AgentEvent) => act(() => emit(e)),
    emitState: (s: AppState) => act(() => emitState(s)),
  };
}

async function openAssignment() {
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "課程" }));
  await userEvent.click(
    await screen.findByRole("button", { name: /期中報告/ }),
  );
}

test("問 AI opens a new conversation with the 作業 chip", async () => {
  const { agentNew, agentSend } = setup();
  await openAssignment();
  await userEvent.click(screen.getByRole("button", { name: "問 AI" }));
  expect(await screen.findByText("作業：期中報告")).toBeInTheDocument();
  expect(agentNew).toHaveBeenCalledTimes(1);
  expect(agentSend).not.toHaveBeenCalled();
});

test("AI 拆步驟 sends the fixed text with the 作業", async () => {
  const { agentSend, agentNew } = setup();
  await openAssignment();
  await userEvent.click(screen.getByRole("button", { name: "AI 拆步驟" }));
  await screen.findByText("作業：期中報告");
  expect(agentNew).toHaveBeenCalledTimes(1);
  expect(agentSend).toHaveBeenCalledTimes(1);
  expect(agentSend).toHaveBeenCalledWith(SPLIT, { assignmentId: "a1" });
});

test("× removes a chip and the next send leaves it out", async () => {
  const { agentSend } = setup();
  await openAssignment();
  await userEvent.click(screen.getByRole("button", { name: "問 AI" }));
  await screen.findByText("作業：期中報告");
  await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "嗨{Enter}");
  expect(agentSend).toHaveBeenLastCalledWith("嗨", { assignmentId: "a1" });
  await userEvent.click(screen.getByRole("button", { name: "移除作業" }));
  expect(screen.queryByText("作業：期中報告")).toBeNull();
  await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "再來{Enter}");
  expect(agentSend).toHaveBeenLastCalledWith("再來");
});

test("while the AI runs, 問 AI and AI 拆步驟 only open the panel and add the chip", async () => {
  const { agentSend, agentNew } = setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ running: true }) }),
  });
  await openAssignment();
  await userEvent.click(screen.getByRole("button", { name: "AI 拆步驟" }));
  expect(await screen.findByText("作業：期中報告")).toBeInTheDocument();
  expect(agentNew).not.toHaveBeenCalled();
  expect(agentSend).not.toHaveBeenCalled();
});

async function dragSelect() {
  render(<App />);
  const day = await screen.findByTestId(`day-${localToday()}`);
  fireEvent.pointerDown(day, { button: 0, clientY: 100 });
  fireEvent.pointerUp(window, { clientY: 200 });
  return screen.findByRole("dialog", { name: "新增行程" });
}

test("交給 AI with a title closes the editor and sends it with the 時段", async () => {
  const { agentSend } = setup();
  await dragSelect();
  await userEvent.type(screen.getByLabelText("標題"), "這週三下午打工");
  await userEvent.click(screen.getByRole("button", { name: "交給 AI" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByText(/^時段：/)).toBeInTheDocument();
  expect(agentSend).toHaveBeenCalledTimes(1);
  expect(agentSend).toHaveBeenCalledWith("這週三下午打工", {
    range: {
      date: localToday(),
      start: expect.stringMatching(/^\d\d:\d\d$/) as string,
      end: expect.stringMatching(/^\d\d:\d\d$/) as string,
    },
  });
});

test("交給 AI without a title sends nothing and focuses the composer", async () => {
  const { agentSend } = setup();
  await dragSelect();
  await userEvent.click(screen.getByRole("button", { name: "交給 AI" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByText(/^時段：/)).toBeInTheDocument();
  expect(agentSend).not.toHaveBeenCalled();
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveFocus();
});

test("a run that changed nothing keeps what the student is typing", async () => {
  const { emit } = setup();
  await openAssignment();
  await userEvent.type(screen.getByLabelText("作業標題"), "改一半");
  emit({ type: "view", view: view({ running: true }) });
  emit({ type: "view", view: view({ running: false }) });
  expect(screen.getByLabelText<HTMLInputElement>("作業標題").value).toBe(
    "期中報告改一半",
  );
});

test("a run that changed the data shows the change and keeps what the student is typing", async () => {
  const { emit, emitState } = setup();
  await openAssignment();
  await userEvent.type(screen.getByLabelText("作業標題"), "改一半");
  emit({ type: "view", view: view({ running: true }) });
  const [a] = state.data.assignments;
  emitState({
    ...state,
    data: {
      ...state.data,
      assignments: [{ ...a!, title: "AI 改的", description: "AI 寫的說明" }],
    },
  });
  emit({ type: "view", view: view({ running: false }) });
  expect(screen.getByLabelText("作業標題")).toHaveValue("期中報告改一半");
  expect(screen.getByLabelText("說明")).toHaveValue("AI 寫的說明");
});

test("two quick AI 拆步驟 clicks start one conversation and send once", async () => {
  let release: () => void = () => {};
  const agentNew = vi.fn(
    () =>
      new Promise<typeof ok>((resolve) => {
        release = () => resolve(ok);
      }),
  );
  const { agentSend } = setup({ agentNew });
  await openAssignment();
  const button = screen.getByRole("button", { name: "AI 拆步驟" });
  fireEvent.click(button);
  fireEvent.click(button);
  act(() => release());
  await screen.findByText("作業：期中報告");
  // The conversation shows before its first message is sent.
  await waitFor(() => expect(agentSend).toHaveBeenCalledTimes(1));
  expect(agentNew).toHaveBeenCalledTimes(1);
});

/** A fake with no key until `addKey()`: the main process reports it on each view read. */
function keyless() {
  let hasKey = false;
  const t = setup({
    agentView: () => Promise.resolve({ ok: true, value: view({ hasKey }) }),
  });
  return {
    ...t,
    addKey: () => {
      hasKey = true;
    },
  };
}

async function handOverWithoutKey() {
  await dragSelect();
  await userEvent.type(screen.getByLabelText("標題"), "這週三下午打工");
  await userEvent.click(screen.getByRole("button", { name: "交給 AI" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "前往設定" }),
  );
}

test("without a key, a trip to 設定 and back puts the handed-over text in the box, unsent", async () => {
  const { agentSend, addKey } = keyless();
  await handOverWithoutKey();
  expect(await screen.findByRole("heading", { name: "設定" })).toBeVisible();
  addKey();
  await userEvent.click(screen.getByRole("button", { name: "← 返回" }));
  expect(await screen.findByLabelText("給 AI 的訊息")).toHaveValue(
    "這週三下午打工",
  );
  expect(agentSend).not.toHaveBeenCalled();
});

test("without a key, closing and reopening the panel after adding one drafts the text", async () => {
  const { agentSend, addKey } = keyless();
  await dragSelect();
  await userEvent.type(screen.getByLabelText("標題"), "這週三下午打工");
  await userEvent.click(screen.getByRole("button", { name: "交給 AI" }));
  await screen.findByRole("button", { name: "前往設定" });
  addKey();
  await userEvent.click(screen.getByRole("button", { name: "AI" }));
  await userEvent.click(screen.getByRole("button", { name: "AI" }));
  expect(await screen.findByLabelText("給 AI 的訊息")).toHaveValue(
    "這週三下午打工",
  );
  expect(agentSend).not.toHaveBeenCalled();
});

test("switching conversation drops a handed-over text that is still waiting", async () => {
  const { agentSend, emit } = keyless();
  await dragSelect();
  await userEvent.type(screen.getByLabelText("標題"), "這週三下午打工");
  await userEvent.click(screen.getByRole("button", { name: "交給 AI" }));
  await screen.findByRole("button", { name: "前往設定" });
  await userEvent.click(screen.getByRole("button", { name: /新對話/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "新對話" }));
  emit({ type: "view", view: view({ hasKey: true }) });
  expect(await screen.findByLabelText("給 AI 的訊息")).toHaveValue("");
  expect(agentSend).not.toHaveBeenCalled();
});

test("switching 課程 and 週曆 keeps the draft in the AI box", async () => {
  setup();
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "AI" }));
  await userEvent.type(await screen.findByLabelText("給 AI 的訊息"), "寫一半");
  await userEvent.click(screen.getByRole("button", { name: "課程" }));
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveValue("寫一半");
  await userEvent.click(screen.getByRole("button", { name: "週曆" }));
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveValue("寫一半");
});
