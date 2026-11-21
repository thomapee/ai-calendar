import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { SettingsScreen } from "./SettingsScreen";

test("the 工作資料夾 shows the default and changes through the folder picker", async () => {
  const state = testState();
  const api = fakeApi(state, {
    pickFolder: () => Promise.resolve({ ok: true, value: "D:\\課業" }),
  });
  const set = vi.spyOn(api, "setWorkspaceRoot");
  window.api = api;
  render(<SettingsScreen state={state} onBack={vi.fn()} />);
  expect(screen.getByText("文件\\AI日曆")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "還原預設" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "變更" }));
  expect(set).toHaveBeenCalledWith("D:\\課業");
});

test("a chosen 工作資料夾 can go back to the default", async () => {
  const state = testState();
  state.data.settings.workspaceRoot = "D:\\課業";
  const api = fakeApi(state);
  const set = vi.spyOn(api, "setWorkspaceRoot");
  window.api = api;
  render(<SettingsScreen state={state} onBack={vi.fn()} />);
  expect(screen.getByText("D:\\課業")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "還原預設" }));
  expect(set).toHaveBeenCalledWith(null);
});
