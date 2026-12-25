import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent, AgentView } from "../../shared/agent";
import type { Api, AppState } from "../../shared/api";
import { App } from "./App";
import { emptyAgentView, fakeApi } from "./test-api";
import { testState } from "./test-state";

const ok = { ok: true as const, value: undefined };

const state = testState({
  courses: [{ id: "c1", name: "微積分", folder: "微積分" }],
  assignments: [
    {
      id: "a1",
      courseId: "c1",
      title: "期中報告",
      due: null,
      description: "",
      status: "未完成",
      folder: "作業\\期中報告",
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

test("問 AI on a 教材 opens a new conversation with its chip, which goes with the message", async () => {
  const { agentNew, agentSend } = setup({
    listFiles: () =>
      Promise.resolve({
        ok: true,
        value: {
          folder: "C:\\f",
          files: [
            {
              name: "第1章.pdf",
              isFolder: false,
              size: 1,
              modified: "2026-12-01T00:00:00.000Z",
            },
          ],
        },
      }),
  });
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "課程" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "問 AI：第1章.pdf" }),
  );
  expect(await screen.findByText("教材：第1章.pdf")).toBeInTheDocument();
  expect(agentNew).toHaveBeenCalledTimes(1);
  const material = {
    courseId: state.data.courses[0]!.id,
    name: "第1章.pdf",
  };
  await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "整理{Enter}");
  expect(agentSend).toHaveBeenLastCalledWith("整理", { material }, []);
  await userEvent.click(screen.getByRole("button", { name: "移除教材" }));
  await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "再來{Enter}");
  expect(agentSend).toHaveBeenLastCalledWith("再來", undefined, []);
});

test("× removes a chip and the next send leaves it out", async () => {
  const { agentSend } = setup();
  await openAssignment();
  await userEvent.click(screen.getByRole("button", { name: "問 AI" }));
  await screen.findByText("作業：期中報告");
  await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "嗨{Enter}");
  expect(agentSend).toHaveBeenLastCalledWith("嗨", { assignmentId: "a1" }, []);
  await userEvent.click(screen.getByRole("button", { name: "移除作業" }));
  expect(screen.queryByText("作業：期中報告")).toBeNull();
  await userEvent.type(screen.getByLabelText("給 AI 的訊息"), "再來{Enter}");
  expect(agentSend).toHaveBeenLastCalledWith("再來", undefined, []);
});

test("while the AI runs, 問 AI only opens the panel and adds the chip", async () => {
  const { agentSend, agentNew } = setup({
    agentView: () =>
      Promise.resolve({ ok: true, value: view({ running: true }) }),
  });
  await openAssignment();
  await userEvent.click(screen.getByRole("button", { name: "問 AI" }));
  expect(await screen.findByText("作業：期中報告")).toBeInTheDocument();
  expect(agentNew).not.toHaveBeenCalled();
  expect(agentSend).not.toHaveBeenCalled();
});

test("two quick 問 AI clicks start one conversation", async () => {
  let release: () => void = () => {};
  const agentNew = vi.fn(
    () =>
      new Promise<typeof ok>((resolve) => {
        release = () => resolve(ok);
      }),
  );
  const { agentSend } = setup({ agentNew });
  await openAssignment();
  const button = screen.getByRole("button", { name: "問 AI" });
  fireEvent.click(button);
  fireEvent.click(button);
  act(() => release());
  await screen.findByText("作業：期中報告");
  expect(agentNew).toHaveBeenCalledTimes(1);
  expect(agentSend).not.toHaveBeenCalled();
});

test("switching 課程, 週曆 and 設定 keeps the draft in the AI box", async () => {
  setup();
  render(<App />);
  await userEvent.type(await screen.findByLabelText("給 AI 的訊息"), "寫一半");
  await userEvent.click(screen.getByRole("button", { name: "課程" }));
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveValue("寫一半");
  await userEvent.click(screen.getByRole("button", { name: "週曆" }));
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveValue("寫一半");
  await userEvent.click(screen.getByRole("button", { name: "設定" }));
  await userEvent.click(await screen.findByRole("button", { name: "← 返回" }));
  expect(screen.getByLabelText("給 AI 的訊息")).toHaveValue("寫一半");
});
