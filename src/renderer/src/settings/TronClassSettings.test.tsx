import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fakeApi, testTronClassStatus } from "../test-api";
import { testState } from "../test-state";
import { TronClassSettings } from "./TronClassSettings";

test("saves TronClass credentials, shows connected status, and clears password input", async () => {
  const connected = {
    configured: true,
    baseUrl: "https://eclass.school.edu.tw",
    username: "B11100001",
    canStore: true,
    loggedIn: true,
    userName: "林小明",
  };
  const save = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: connected }),
  );
  window.api = fakeApi(testState(), {
    getTronClassStatus: () =>
      Promise.resolve({ ok: true, value: testTronClassStatus }),
    saveTronClassAccount: save,
  });

  render(<TronClassSettings />);
  await userEvent.selectOptions(
    await screen.findByLabelText("學校"),
    "其他學校",
  );
  await userEvent.type(
    await screen.findByLabelText("學校 TronClass 網址"),
    "https://eclass.school.edu.tw",
  );
  await userEvent.type(screen.getByLabelText("TronClass 帳號"), "B11100001");
  await userEvent.type(screen.getByLabelText("TronClass 密碼"), "my-pw");
  await userEvent.click(screen.getByRole("button", { name: "儲存並登入" }));

  expect(save).toHaveBeenCalledWith({
    baseUrl: "https://eclass.school.edu.tw",
    username: "B11100001",
    password: "my-pw",
  });
  expect(await screen.findByText("已連線（林小明）")).toBeInTheDocument();
  expect(screen.queryByText("my-pw")).toBeNull();
});

test("allows removing a saved TronClass account", async () => {
  let configured = true;
  const remove = vi.fn(() => {
    configured = false;
    return Promise.resolve({ ok: true as const, value: undefined });
  });
  window.api = fakeApi(testState(), {
    getTronClassStatus: () =>
      Promise.resolve({
        ok: true,
        value: configured
          ? {
              configured: true,
              baseUrl: "https://eclass.school.edu.tw",
              username: "B11100001",
              canStore: true,
              loggedIn: true,
              userName: "林小明",
            }
          : testTronClassStatus,
      }),
    removeTronClassAccount: remove,
  });

  render(<TronClassSettings />);
  expect(await screen.findByText("已連線（林小明）")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "移除" }));
  expect(remove).toHaveBeenCalled();
  expect(await screen.findByLabelText("學校")).toBeInTheDocument();
});

test("choosing a school saves its TronClass URL", async () => {
  const save = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: testTronClassStatus }),
  );
  window.api = fakeApi(testState(), {
    getTronClassStatus: () =>
      Promise.resolve({ ok: true, value: testTronClassStatus }),
    saveTronClassAccount: save,
  });

  render(<TronClassSettings />);
  await userEvent.selectOptions(
    await screen.findByLabelText("學校"),
    "國立彰化師範大學",
  );
  expect(screen.queryByLabelText("學校 TronClass 網址")).toBeNull();
  await userEvent.type(screen.getByLabelText("TronClass 帳號"), "S1");
  await userEvent.type(screen.getByLabelText("TronClass 密碼"), "pw");
  await userEvent.click(screen.getByRole("button", { name: "儲存並登入" }));

  expect(save).toHaveBeenCalledWith({
    baseUrl: "https://tronclass.ncue.edu.tw",
    username: "S1",
    password: "pw",
  });
});
