import { render, screen } from "@testing-library/react";
import type { PlannerBridge } from "@/lib/desktop-bridge";
import { DoWithAiButton } from "./do-with-ai-button";

const win = window as unknown as { planner?: PlannerBridge };

afterEach(() => {
  delete win.planner;
});

describe("DoWithAiButton", () => {
  it("is hidden in the web build", () => {
    const { container } = render(<DoWithAiButton itemId="01ITEM" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("opens the AI 代理 tab for the item in the desktop app", () => {
    win.planner = { isDesktop: true } as PlannerBridge;
    render(<DoWithAiButton itemId="01ITEM" />);
    expect(screen.getByRole("link", { name: "交給 AI 代理" })).toHaveAttribute(
      "href",
      "/agent?item=01ITEM",
    );
  });
});
