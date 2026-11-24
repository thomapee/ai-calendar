import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
