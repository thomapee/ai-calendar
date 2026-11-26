import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TronClassProgress } from "../../../shared/tronclass";
import { fakeApi, testTronClassCheck } from "../test-api";
import { testState } from "../test-state";
import { TronClassCheck } from "./TronClassCheck";

test("重新整理作業 says nothing when it works, and names what failed", async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      value: { ...testTronClassCheck, newCourses: ["微積分"] },
    })
    .mockResolvedValueOnce({
      ok: true,
      value: {
        ...testTronClassCheck,
        errors: [
          { course: "線性代數", message: "TronClass 請求失敗" },
          { course: "英文", message: "TronClass 請求失敗" },
        ],
      },
    })
    .mockResolvedValueOnce({ ok: false, error: "尚未設定 TronClass 帳號" });
  window.api = fakeApi(testState(), { checkTronClass: check });
  const onMessage = vi.fn();

  render(<TronClassCheck onMessage={onMessage} />);
  const button = screen.getByRole("button", { name: "重新整理作業" });
  await userEvent.click(button);
  expect(onMessage).not.toHaveBeenCalled();
  expect(screen.queryByRole("region")).toBeNull();

  await userEvent.click(button);
  expect(onMessage).toHaveBeenLastCalledWith(
    "無法讀取 線性代數：TronClass 請求失敗等 2 項",
  );
  await userEvent.click(button);
  expect(onMessage).toHaveBeenLastCalledWith("尚未設定 TronClass 帳號");
});

test("a running check shows how many courses are read", async () => {
  let report: (p: TronClassProgress) => void = () => {};
  let finish: () => void = () => {};
  window.api = fakeApi(testState(), {
    onTronClassProgress: (cb) => {
      report = cb;
      return () => {};
    },
    checkTronClass: () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, value: testTronClassCheck });
      }),
  });

  render(<TronClassCheck onMessage={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "重新整理作業" }));
  expect(screen.getByRole("button")).toHaveTextContent("重新整理中…");
  act(() => report({ done: 3, total: 10 }));
  expect(screen.getByRole("button")).toHaveTextContent("讀取課程 3/10");
  finish();
  expect(
    await screen.findByRole("button", { name: "重新整理作業" }),
  ).toBeEnabled();
});
