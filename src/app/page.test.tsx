import { render, screen } from "@testing-library/react";
import Home from "./page";

describe("Home", () => {
  it("renders the landing heading in Traditional Chinese", () => {
    render(<Home />);
    expect(
      screen.getByRole("heading", { level: 1, name: "開發環境已就緒" }),
    ).toBeInTheDocument();
  });
});
