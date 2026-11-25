import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TronClassProgress } from "../../../shared/tronclass";
import { fakeApi, testTronClassCheck } from "../test-api";
import { testState } from "../test-state";
import { TronClassCheck } from "./TronClassCheck";

test("檢查 TronClass shows what came in, and a failure's message", async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      value: {
        ...testTronClassCheck,
        newCourses: ["微積分"],
        newAssignments: [{ course: "微積分", title: "作業一" }],
        files: [{ course: "微積分", name: "ch1.pdf" }],
        notices: [
          { where: "學校", title: "停課", time: "2026-11-20 09:00", text: "" },
        ],
        errors: [{ course: "線性代數", message: "TronClass 請求失敗" }],
      },
    })
    .mockResolvedValueOnce({ ok: false, error: "尚未設定 TronClass 帳號" });
  window.api = fakeApi(testState(), { checkTronClass: check });

  render(<TronClassCheck />);
  await userEvent.click(screen.getByRole("button", { name: "檢查 TronClass" }));
  const panel = await screen.findByRole("region", { name: "TronClass 結果" });
  expect(panel).toHaveTextContent("新增課程：微積分");
  expect(panel).toHaveTextContent("微積分：作業一");
  expect(panel).toHaveTextContent("ch1.pdf");
  expect(panel).toHaveTextContent("[學校] 停課");
  expect(panel).toHaveTextContent("線性代數：TronClass 請求失敗");

  await userEvent.click(screen.getByRole("button", { name: "檢查 TronClass" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "尚未設定 TronClass 帳號",
  );
});

test("a running check shows how many courses are read, then files downloaded", async () => {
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

  render(<TronClassCheck />);
  await userEvent.click(screen.getByRole("button", { name: "檢查 TronClass" }));
  expect(screen.getByRole("button")).toHaveTextContent("檢查中…");
  act(() => report({ phase: "讀取", done: 3, total: 10 }));
  expect(screen.getByRole("button")).toHaveTextContent("讀取課程 3/10");
  act(() => report({ phase: "下載", done: 23, total: 84 }));
  expect(screen.getByRole("button")).toHaveTextContent("下載檔案 23/84");
  finish();
  expect(
    (await screen.findAllByRole("button", { name: "檢查 TronClass" }))[0],
  ).toBeEnabled();
});
