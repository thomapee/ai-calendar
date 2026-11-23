import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "./Composer";

function setup(running = false) {
  const onSend = vi.fn(() => Promise.resolve(true));
  const onStop = vi.fn();
  render(<Composer running={running} onSend={onSend} onStop={onStop} />);
  return { onSend, onStop, box: screen.getByLabelText("給 AI 的訊息") };
}

test("Enter sends, clears the box and keeps focus", async () => {
  const { onSend, box } = setup();
  await userEvent.type(box, "讀第1章{Enter}");
  expect(onSend).toHaveBeenCalledWith("讀第1章");
  expect(box).toHaveValue("");
  expect(box).toHaveFocus();
});

test("Shift+Enter adds a line instead of sending", async () => {
  const { onSend, box } = setup();
  await userEvent.type(box, "一{Shift>}{Enter}{/Shift}二");
  expect(onSend).not.toHaveBeenCalled();
  expect(box).toHaveValue("一\n二");
});

test("Enter while an input method is composing does not send", () => {
  const { onSend, box } = setup();
  fireEvent.change(box, { target: { value: "ㄋㄧ" } });
  fireEvent.keyDown(box, { key: "Enter", isComposing: true });
  fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
  expect(onSend).not.toHaveBeenCalled();
  expect(box).toHaveValue("ㄋㄧ");
});

test("a refused message stays in the box", async () => {
  const onSend = vi.fn(() => Promise.resolve(false));
  render(<Composer running={false} onSend={onSend} onStop={vi.fn()} />);
  const box = screen.getByLabelText("給 AI 的訊息");
  await userEvent.type(box, "嗨{Enter}");
  expect(box).toHaveValue("嗨");
});

test("停止 is hidden while idle", () => {
  setup();
  expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
});

test("停止 shows while running and stops", async () => {
  const { onStop } = setup(true);
  await userEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(onStop).toHaveBeenCalled();
});

test("a second Enter while sending does not send again", async () => {
  let accept: (ok: boolean) => void = () => {};
  const onSend = vi.fn(
    () => new Promise<boolean>((resolve) => (accept = resolve)),
  );
  render(<Composer running={false} onSend={onSend} onStop={vi.fn()} />);
  const box = screen.getByLabelText("給 AI 的訊息");
  await userEvent.type(box, "嗨{Enter}{Enter}");
  expect(onSend).toHaveBeenCalledTimes(1);
  await act(() => {
    accept(true);
    return Promise.resolve();
  });
  expect(box).toHaveValue("");
});

test("a draft replaces the text and focuses the box; the same text again works with a new id", () => {
  const props = { running: false, onSend: vi.fn(), onStop: vi.fn() };
  const { rerender } = render(
    <Composer {...props} draft={{ text: "草稿", id: 1 }} />,
  );
  const box = screen.getByLabelText("給 AI 的訊息");
  expect(box).toHaveValue("草稿");
  expect(box).toHaveFocus();

  fireEvent.change(box, { target: { value: "改過了" } });
  rerender(<Composer {...props} draft={{ text: "草稿", id: 1 }} />);
  expect(box).toHaveValue("改過了");
  rerender(<Composer {...props} draft={{ text: "草稿", id: 2 }} />);
  expect(box).toHaveValue("草稿");
});
