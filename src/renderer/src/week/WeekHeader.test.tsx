import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { WeekHeader } from "./WeekHeader";

const header = (onDate = vi.fn()) =>
  render(
    <WeekHeader
      weekStart="2026-11-23"
      today="2026-11-27"
      weekStartsOn={1}
      onDate={onDate}
    />,
  );

test("上週, 下週 and 今天 move the week", () => {
  const onDate = vi.fn();
  header(onDate);
  fireEvent.click(screen.getByRole("button", { name: "‹ 上週" }));
  fireEvent.click(screen.getByRole("button", { name: "下週 ›" }));
  fireEvent.click(screen.getByRole("button", { name: "今天" }));
  expect(onDate.mock.calls).toEqual([
    ["2026-11-16"],
    ["2026-11-30"],
    ["2026-11-27"],
  ]);
});

test("the range opens a month to pick a date from", () => {
  const onDate = vi.fn();
  header(onDate);
  fireEvent.click(screen.getByRole("button", { name: /選擇日期/ }));
  expect(screen.getByText("2026年11月")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "下個月" }));
  fireEvent.click(screen.getByRole("button", { name: "2026-12-15" }));
  expect(onDate).toHaveBeenCalledWith("2026-12-15");
  expect(screen.queryByText("2026年12月")).not.toBeInTheDocument();
});
