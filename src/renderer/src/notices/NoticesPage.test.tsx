import { act, render, screen } from "@testing-library/react";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { NOTICES_CHANGED, NoticesPage } from "./NoticesPage";

test("the 通知 page lists TronClass notices and reads them again after 登入課程", async () => {
  const notices = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, value: [] })
    .mockResolvedValueOnce({
      ok: true,
      value: [
        {
          key: "bulletin:7",
          where: "資料結構",
          title: "停課通知",
          time: "2026-11-20 09:00",
          text: "週三停課",
        },
      ],
    });
  window.api = fakeApi(testState(), { getTronClassNotices: notices });

  render(<NoticesPage header={() => null} />);
  expect(await screen.findByText(/還沒有通知/)).toBeInTheDocument();
  act(() => void window.dispatchEvent(new Event(NOTICES_CHANGED)));
  expect(await screen.findByText("停課通知")).toBeInTheDocument();
  expect(screen.getByText("資料結構")).toBeInTheDocument();
  expect(screen.getByText("週三停課")).toBeInTheDocument();
});
