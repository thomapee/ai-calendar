import { act, fireEvent, render, screen } from "@testing-library/react";
import { Toast } from "./Toast";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

test("closes itself after 4 seconds", () => {
  const onClose = vi.fn();
  render(<Toast message="已復原" onClose={onClose} />);
  tick(3999);
  expect(onClose).not.toHaveBeenCalled();
  tick(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a new message gets its own 4 seconds", () => {
  const onClose = vi.fn();
  const { rerender } = render(<Toast message="一" onClose={onClose} />);
  tick(3000);
  rerender(<Toast message="二" onClose={onClose} />);
  tick(3000);
  expect(onClose).not.toHaveBeenCalled();
  tick(1000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the same text shown again (new id) restarts the timer", () => {
  const onClose = vi.fn();
  const { rerender } = render(<Toast message="一" id={1} onClose={onClose} />);
  tick(3000);
  rerender(<Toast message="一" id={2} onClose={onClose} />);
  tick(3000);
  expect(onClose).not.toHaveBeenCalled();
  tick(1000);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the pointer over it pauses the timer; leaving restarts a full 4 seconds", () => {
  const onClose = vi.fn();
  render(<Toast message="一" onClose={onClose} />);
  const toast = screen.getByRole("status");
  tick(3000);
  fireEvent.pointerEnter(toast);
  tick(60_000);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.pointerLeave(toast);
  tick(3999);
  expect(onClose).not.toHaveBeenCalled();
  tick(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("× closes at once", () => {
  const onClose = vi.fn();
  render(<Toast message="一" onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "關閉" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
