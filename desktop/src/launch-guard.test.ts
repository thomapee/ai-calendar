// @vitest-environment node
import { describe, expect, it } from "vitest";
import { refusesDebugging, testHooksEnabled } from "./launch-guard";

const switches =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name);
const INSPECTOR = "ws://127.0.0.1:9229/abc";

describe("refusesDebugging", () => {
  it("refuses a remote debugging port without the Node inspector", () => {
    expect(refusesDebugging(switches("remote-debugging-port"), undefined)).toBe(
      true,
    );
  });

  it("refuses a remote debugging pipe without the Node inspector", () => {
    expect(refusesDebugging(switches("remote-debugging-pipe"), undefined)).toBe(
      true,
    );
  });

  it("allows a normal launch", () => {
    expect(refusesDebugging(switches(), undefined)).toBe(false);
    expect(refusesDebugging(switches("lang"), undefined)).toBe(false);
  });

  it("allows debugging switches when the Node inspector is active (test copy only)", () => {
    expect(refusesDebugging(switches("remote-debugging-port"), INSPECTOR)).toBe(
      false,
    );
  });
});

describe("testHooksEnabled", () => {
  it("needs both PLANNER_TEST=1 and an active Node inspector", () => {
    expect(testHooksEnabled({ PLANNER_TEST: "1" }, INSPECTOR)).toBe(true);
    expect(testHooksEnabled({ PLANNER_TEST: "1" }, undefined)).toBe(false);
    expect(testHooksEnabled({}, INSPECTOR)).toBe(false);
    expect(testHooksEnabled({ PLANNER_TEST: "true" }, INSPECTOR)).toBe(false);
  });
});
