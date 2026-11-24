import { render, screen } from "@testing-library/react";
import { Sources } from "./Sources";

const sources = [
  { title: "mol.gov.tw", uri: "https://g.example/r/1" },
  { title: "wikipedia.org", uri: "https://g.example/r/2" },
];

test("shows a 來源 label and a chip per source that opens in the browser", () => {
  render(<Sources sources={sources} />);
  expect(screen.getByText("來源")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: "mol.gov.tw" });
  expect(link).toHaveAttribute("href", "https://g.example/r/1");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  expect(screen.getByRole("link", { name: "wikipedia.org" })).toBeVisible();
});

test("shows Google's suggestions in a frame that cannot run script or navigate the app", () => {
  const { container } = render(
    <Sources
      sources={sources}
      suggestionsHtml="<div class='c'>最低工資</div>"
    />,
  );
  const frame = container.querySelector("iframe")!;
  expect(frame).toBeTruthy();
  const sandbox = frame.getAttribute("sandbox")!.split(/\s+/).sort();
  expect(sandbox).toEqual(["allow-popups", "allow-popups-to-escape-sandbox"]);
  expect(frame.getAttribute("srcdoc")).toContain("最低工資");
  // Links without a target would navigate the frame itself; they must open as popups.
  expect(frame.getAttribute("srcdoc")).toContain('<base target="_blank">');
  expect(frame).toHaveAttribute("title", "Google 搜尋建議");
});

test("works with suggestions only, and with sources only", () => {
  const { container, rerender } = render(
    <Sources sources={[]} suggestionsHtml="<p>x</p>" />,
  );
  expect(screen.queryByText("來源")).toBeNull();
  expect(container.querySelector("iframe")).toBeTruthy();
  rerender(<Sources sources={sources} />);
  expect(container.querySelector("iframe")).toBeNull();
});

test("a source that is not a web address is named but not linked", () => {
  render(
    <Sources sources={[{ title: "壞連結", uri: "javascript:alert(1)" }]} />,
  );
  expect(screen.getByText("壞連結")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});
