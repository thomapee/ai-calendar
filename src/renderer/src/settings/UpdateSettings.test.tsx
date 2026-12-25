import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UpdateProgress } from "../../../shared/update";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { UpdateSettings } from "./UpdateSettings";

test("shows the version and says when it is the newest", async () => {
  window.api = fakeApi(testState());
  render(<UpdateSettings />);
  expect(await screen.findByText("目前版本 1.0.0")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "檢查更新" }));
  expect(
    await screen.findByText("目前版本 1.0.0，已是最新版。"),
  ).toBeInTheDocument();
});

test("shows why checking failed", async () => {
  window.api = fakeApi(testState(), {
    checkUpdate: () =>
      Promise.resolve({
        ok: false,
        error: "無法連線到 GitHub，請確認網路後再試一次",
      }),
  });
  render(<UpdateSettings />);
  await userEvent.click(
    await screen.findByRole("button", { name: "檢查更新" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "無法連線到 GitHub",
  );
  expect(screen.getByRole("button", { name: "檢查更新" })).toBeEnabled();
});

test("updates to a newer version, showing the download's progress, also after leaving 設定", async () => {
  let progress: (p: UpdateProgress) => void = () => {};
  let finish: (r: { ok: false; error: string }) => void = () => {};
  const updateApp = vi.fn(
    () =>
      new Promise<{ ok: false; error: string }>((resolve) => {
        finish = resolve;
      }),
  );
  window.api = fakeApi(testState(), {
    checkUpdate: () =>
      Promise.resolve({
        ok: true,
        value: { current: "1.0.0", latest: "1.1.0" },
      }),
    updateApp,
    onUpdateProgress: (cb) => {
      progress = cb;
      return () => {};
    },
  });
  const first = render(<UpdateSettings />);
  await userEvent.click(
    await screen.findByRole("button", { name: "檢查更新" }),
  );
  expect(
    await screen.findByText("目前版本 1.0.0，有新版 1.1.0。"),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "更新" }));
  expect(updateApp).toHaveBeenCalled();
  act(() => progress({ received: 50, total: 200 }));
  expect(screen.getByRole("status")).toHaveTextContent("下載中 25%");

  // The student leaves 設定 and comes back while it downloads; then it fails.
  first.unmount();
  render(<UpdateSettings />);
  act(() => progress({ received: 100, total: 200 }));
  expect(screen.getByRole("status")).toHaveTextContent("下載中 50%");
  act(() => finish({ ok: false, error: "下載中斷，請再試一次" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("下載中斷");
  expect(screen.getByRole("button", { name: "更新" })).toBeEnabled();
});

test("a 更新 that fails while 設定 is closed is told when it opens again", async () => {
  let finish: (r: { ok: false; error: string }) => void = () => {};
  window.api = fakeApi(testState(), {
    checkUpdate: () =>
      Promise.resolve({
        ok: true,
        value: { current: "1.0.0", latest: "1.1.0" },
      }),
    updateApp: () => new Promise((resolve) => (finish = resolve)),
  });
  const first = render(<UpdateSettings />);
  // What the tests before left: a failed 更新 offers it again.
  if (screen.queryByRole("button", { name: "檢查更新" }))
    await userEvent.click(screen.getByRole("button", { name: "檢查更新" }));
  await userEvent.click(await screen.findByRole("button", { name: "更新" }));
  first.unmount();
  await act(async () => {
    finish({ ok: false, error: "GitHub 忙線" });
    await Promise.resolve();
  });
  render(<UpdateSettings />);
  expect(await screen.findByRole("alert")).toHaveTextContent("GitHub 忙線");
  await userEvent.click(screen.getByRole("button", { name: "更新" }));
  expect(screen.queryByRole("alert")).toBeNull();
});
