import { render, screen } from "@testing-library/react";
import { Markdown, escapeCurrency } from "./Markdown";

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
  // Headers never break character by character in the narrow panel; the table scrolls instead.
  expect(screen.getByRole("columnheader", { name: "甲" })).toHaveClass(
    "whitespace-nowrap",
  );
  expect(screen.getByRole("cell", { name: "2" })).toBeInTheDocument();
});

test("inline and block math are typeset", () => {
  const { container } = render(
    <Markdown text={"行內 $Q_3$ 與\n\n$$\n\\frac{a}{b}\n$$"} />,
  );
  expect(container.querySelectorAll(".katex").length).toBe(2);
  const display = container.querySelector(".katex-display");
  expect(display).not.toBeNull();
  // One rule on the wrapper keeps wide formulas from widening the panel.
  expect(container.firstElementChild).toHaveClass(
    "[&_.katex-display]:overflow-x-auto",
  );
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

test("a fence without a language has no inline-code styling on its code", () => {
  const { container } = render(<Markdown text={"```\nplain\n```"} />);
  const code = container.querySelector("pre code");
  expect(code).toHaveTextContent("plain");
  expect(code?.className ?? "").not.toMatch(/bg-paper|rounded|px-1/);
});

test("currency such as NT$ is not math; real math still is", () => {
  const { container, rerender } = render(
    <Markdown text={"每小時 NT$190，週薪約 NT$3,800"} />,
  );
  expect(container.querySelector(".katex")).toBeNull();
  expect(container).toHaveTextContent("每小時 NT$190，週薪約 NT$3,800");
  rerender(<Markdown text={"$Q_3 - Q_1$ 與 $x$ 和 NT$5"} />);
  expect(container.querySelectorAll(".katex")).toHaveLength(2);
  expect(container).toHaveTextContent(/NT\$5/);
});

test("code keeps NT$ as written", () => {
  const { container } = render(
    <Markdown text={"`NT$190` 與\n\n```\nNT$190 NT$3,800\n```"} />,
  );
  expect(container.querySelector("pre")).toHaveTextContent("NT$190 NT$3,800");
  expect(container.querySelector("p code")).toHaveTextContent("NT$190");
});

test.each([
  ["NT$190 and US$5", "NT\\$190 and US\\$5"],
  ["$x$ and $a+b$", "$x$ and $a+b$"],
  ["`NT$1` NT$2", "`NT$1` NT\\$2"],
  ["```\nNT$1\n```\nNT$2", "```\nNT$1\n```\nNT\\$2"],
  ["```\nNT$1", "```\nNT$1"],
])("escapeCurrency(%j)", (input, expected) => {
  expect(escapeCurrency(input)).toBe(expected);
});

test("links other than http(s) are plain text", () => {
  render(
    <Markdown
      text={
        "[a](#x) [b](/rel) [c](mailto:x@y.z) [d](https://e.com) [e](HTTP://F.com) 註[^1]\n\n[^1]: 說明"
      }
    />,
  );
  for (const name of ["a", "b", "c"])
    expect(screen.getByText(name).closest("a")).toBeNull();
  expect(screen.getByText("d")).toHaveAttribute("href", "https://e.com");
  expect(screen.getByText("e")).toHaveAttribute("href", "HTTP://F.com");
  expect(document.querySelectorAll("a[href^='#']")).toHaveLength(0);
});

test("paragraphs keep single line breaks", () => {
  render(<Markdown text={"第一行\n第二行"} />);
  expect(screen.getByText(/第一行/)).toHaveClass("whitespace-pre-line");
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

test("bold ending in full-width punctuation right before Chinese still bolds", () => {
  render(<Markdown text={"**2 月（Feb）**出席人數最多，共 **37 人**。"} />);
  expect(screen.getByText("2 月（Feb）").tagName).toBe("STRONG");
  expect(screen.getByText("37 人").tagName).toBe("STRONG");
});
