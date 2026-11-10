// @vitest-environment node
import { describe, expect, it } from "vitest";
import { checkRect } from "./agent-bounds";

const CONTENT = { width: 1280, height: 800 };

describe("checkRect", () => {
  it("rounds a rect inside the window", () => {
    expect(
      checkRect({ x: 16.4, y: 80.6, width: 900.2, height: 600.5 }, CONTENT),
    ).toEqual({ x: 16, y: 81, width: 900, height: 601 });
  });

  it("clamps a rect that runs past the content edge", () => {
    expect(
      checkRect({ x: 1200, y: 700, width: 500, height: 500 }, CONTENT),
    ).toEqual({ x: 1200, y: 700, width: 80, height: 100 });
    expect(
      checkRect({ x: 5000, y: 5000, width: 10, height: 10 }, CONTENT),
    ).toEqual({ x: 1280, y: 800, width: 0, height: 0 });
  });

  it("clamps a slightly negative x/y to 0, keeping the far edge in place", () => {
    expect(
      checkRect({ x: -0.6, y: -3, width: 100, height: 50 }, CONTENT),
    ).toEqual({ x: 0, y: 0, width: 99, height: 47 });
    expect(
      checkRect({ x: -200, y: 0, width: 100, height: 50 }, CONTENT),
    ).toEqual({ x: 0, y: 0, width: 0, height: 50 });
  });

  it.each([
    undefined,
    null,
    "rect",
    [0, 0, 10, 10],
    { x: 0, y: 0, width: 10 },
    { x: 0, y: 0, width: -10, height: 10 },
    { x: 0, y: 0, width: 10, height: -1 },
    { x: Number.NaN, y: 0, width: 10, height: 10 },
    { x: 0, y: Infinity, width: 10, height: 10 },
    { x: -Infinity, y: 0, width: 10, height: 10 },
    { x: "0", y: 0, width: 10, height: 10 },
  ])("rejects %j", (raw) => {
    expect(checkRect(raw, CONTENT)).toBeNull();
  });
});
