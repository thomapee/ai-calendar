import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { SettingsScreen } from "./SettingsScreen";

test("the 工作資料夾 shows the default and is changed through the folder dialog", async () => {
  const state = testState();
  const api = fakeApi(state);
  const choose = vi.spyOn(api, "chooseWorkspaceRoot");
  window.api = api;
  render(<SettingsScreen state={state} onBack={vi.fn()} />);
  expect(screen.getByText("文件\\AI日曆")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "還原預設" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "變更" }));
  expect(choose).toHaveBeenCalled();
});

test("a chosen 工作資料夾 can go back to the default", async () => {
  const state = testState();
  state.data.settings.workspaceRoot = "D:\\課業";
  const api = fakeApi(state);
  const reset = vi.spyOn(api, "resetWorkspaceRoot");
  window.api = api;
  render(<SettingsScreen state={state} onBack={vi.fn()} />);
  expect(screen.getByText("D:\\課業")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "還原預設" }));
  expect(reset).toHaveBeenCalled();
});

test("the version of the app shows at the bottom", async () => {
  const state = testState();
  window.api = fakeApi(state, { appVersion: () => Promise.resolve("0.1.0") });
  render(<SettingsScreen state={state} onBack={vi.fn()} />);
  expect(await screen.findByText("AI日曆 0.1.0")).toBeInTheDocument();
});

test("清空所有資料 asks once more before it clears", async () => {
  const state = testState();
  const api = fakeApi(state);
  const clear = vi.spyOn(api, "clearAllData");
  window.api = api;
  render(<SettingsScreen state={state} onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "清空所有資料" }));
  expect(clear).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.queryByRole("button", { name: "確定清空" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "清空所有資料" }));
  await userEvent.click(screen.getByRole("button", { name: "確定清空" }));
  expect(clear).toHaveBeenCalledTimes(1);
});
