import { serverNow } from "./clock";

const FAKE = "2026-11-12T14:00:00+08:00";
const FAKE_MS = Date.parse(FAKE);
const real = () => 42;

describe("serverNow", () => {
  it("uses the real clock without PLANNER_FAKE_NOW", () => {
    expect(serverNow({ NODE_ENV: "development" }, real)).toBe(42);
  });

  it("honours PLANNER_FAKE_NOW outside production", () => {
    expect(
      serverNow({ NODE_ENV: "development", PLANNER_FAKE_NOW: FAKE }, real),
    ).toBe(FAKE_MS);
    expect(serverNow({ NODE_ENV: "test", PLANNER_FAKE_NOW: FAKE }, real)).toBe(
      FAKE_MS,
    );
  });

  it("honours PLANNER_FAKE_NOW in production only with PLANNER_EVAL=1", () => {
    expect(
      serverNow(
        { NODE_ENV: "production", PLANNER_EVAL: "1", PLANNER_FAKE_NOW: FAKE },
        real,
      ),
    ).toBe(FAKE_MS);
  });

  it("ignores PLANNER_FAKE_NOW in production without PLANNER_EVAL=1", () => {
    expect(
      serverNow({ NODE_ENV: "production", PLANNER_FAKE_NOW: FAKE }, real),
    ).toBe(42);
    expect(
      serverNow(
        {
          NODE_ENV: "production",
          PLANNER_EVAL: "true",
          PLANNER_FAKE_NOW: FAKE,
        },
        real,
      ),
    ).toBe(42);
  });

  it("refuses an unreadable PLANNER_FAKE_NOW when it is honoured", () => {
    expect(() =>
      serverNow({ NODE_ENV: "development", PLANNER_FAKE_NOW: "soon" }, real),
    ).toThrow("PLANNER_FAKE_NOW");
  });
});
