import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fakeApi } from "../test-api";
import { testState } from "../test-state";
import { SubmitToTronClass } from "./SubmitToTronClass";

test("繳交到 TronClass lists 產出 (all checked), sends the chosen files and the 留言", async () => {
  const submit = vi.fn(() =>
    Promise.resolve({ ok: true as const, value: "已繳交到 TronClass：b.py" }),
  );
  window.api = fakeApi(testState(), {
    listFiles: () =>
      Promise.resolve({
        ok: true,
        value: {
          folder: "C:\\x\\產出",
          missing: false,
          files: ["a.py", "b.py"].map((name) => ({
            name,
            isFolder: false,
            size: 1,
            modified: "",
          })),
        },
      }),
    submitToTronClass: submit,
  });

  render(<SubmitToTronClass assignmentId="a1" />);
  await userEvent.click(
    screen.getByRole("button", { name: "繳交到 TronClass" }),
  );
  await userEvent.click(await screen.findByRole("checkbox", { name: "a.py" }));
  await userEvent.type(screen.getByLabelText("留言"), "請查收");
  await userEvent.click(screen.getByRole("button", { name: "送出" }));

  expect(submit).toHaveBeenCalledWith({
    assignmentId: "a1",
    files: ["b.py"],
    comment: "請查收",
  });
  expect(
    await screen.findByRole("button", { name: "繳交到 TronClass" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/已繳交到 TronClass/)).toBeNull();
});
