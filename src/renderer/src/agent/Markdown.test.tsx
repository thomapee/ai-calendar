import { render, screen } from "@testing-library/react";
import { Markdown } from "./Markdown";

test("headings, bold and lists become elements", () => {
  render(
    <Markdown text={"### 標題\n\n**粗體**\n\n- 一\n- 二\n\n1. 甲\n2. 乙"} />,
  );
  expect(screen.getByRole("heading", { name: "標題" })).toBeInTheDocument();
  expect(screen.getByText("粗體").tagName).toBe("STRONG");
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
});

test("a table is a table inside a scrolling wrapper", () => {
  render(<Markdown text={"| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |"} />);
  const table = screen.getByRole("table");
  expect(table.parentElement).toHaveClass("overflow-x-auto");
  expect(screen.getByRole("columnheader", { name: "甲" })).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "2" })).toBeInTheDocument();
});

test("inline and block math are typeset", () => {
  const { container } = render(
    <Markdown text={"行內 $Q_3$ 與\n\n$$\n\\frac{a}{b}\n$$"} />,
  );
  expect(container.querySelectorAll(".katex").length).toBe(2);
  const display = container.querySelector(".katex-display");
  expect(display).not.toBeNull();
  expect(display?.parentElement).toHaveClass("overflow-x-auto");
});

test("broken math does not throw", () => {
  const { container } = render(<Markdown text={"$\\frac{$"} />);
  expect(container.textContent).not.toBe("");
});

test("fenced and inline code", () => {
  const { container } = render(
    <Markdown text={"`x`\n\n```py\nprint(1)\n```"} />,
  );
  expect(screen.getByText("x").tagName).toBe("CODE");
  expect(container.querySelector("pre")).toHaveTextContent("print(1)");
});

test("raw html is shown as text, not made into elements", () => {
  const { container } = render(
    <Markdown
      text={'<script>alert(1)</script> <img src=x onerror="alert(1)">'}
    />,
  );
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toContain("<script>");
});

test("a web link opens outside the app; a javascript: link has no href", () => {
  render(
    <Markdown text={"[好](https://example.com) [壞](javascript:alert(1))"} />,
  );
  const good = screen.getByText("好");
  expect(good).toHaveAttribute("href", "https://example.com");
  expect(good).toHaveAttribute("target", "_blank");
  expect(good).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  expect(screen.getByText("壞")).not.toHaveAttribute("href");
});

test("an image shows as its alt text", () => {
  const { container } = render(
    <Markdown text={"![一隻貓](https://x.test/a.png)"} />,
  );
  expect(container.querySelector("img")).toBeNull();
  expect(container).toHaveTextContent("一隻貓");
});

test.each([
  "```py\nprint(1",
  "| a | b |\n| --- |",
  "| a | b",
  "price $5 and $",
  "$$\n\\frac{1}{",
  "**粗",
  "[連結](https://exa",
  "- ",
  "",
])("a half-written reply (%j) does not throw", (text) => {
  expect(() => render(<Markdown text={text} />)).not.toThrow();
});
