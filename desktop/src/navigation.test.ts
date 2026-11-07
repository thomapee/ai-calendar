// @vitest-environment node
import { describe, expect, it } from "vitest";
import { externalLinkTarget, isAllowedNavigation } from "./navigation";

const ORIGIN = "http://127.0.0.1:5123";

describe("isAllowedNavigation", () => {
  it("allows same-origin URLs", () => {
    expect(isAllowedNavigation(`${ORIGIN}/settings`, ORIGIN)).toBe(true);
  });

  it("rejects another port", () => {
    expect(isAllowedNavigation("http://127.0.0.1:5124/settings", ORIGIN)).toBe(
      false,
    );
  });

  it("rejects file URLs", () => {
    expect(isAllowedNavigation("file:///C:/x", ORIGIN)).toBe(false);
  });

  it("rejects localhost against a 127.0.0.1 origin", () => {
    expect(isAllowedNavigation("http://localhost:5123/", ORIGIN)).toBe(false);
  });

  it("rejects unparseable URLs", () => {
    expect(isAllowedNavigation("not a url", ORIGIN)).toBe(false);
  });
});

describe("externalLinkTarget", () => {
  it("returns http and https URLs", () => {
    expect(externalLinkTarget("https://cool.ntu.edu.tw/x")).toBe(
      "https://cool.ntu.edu.tw/x",
    );
    expect(externalLinkTarget("http://example.com/")).toBe(
      "http://example.com/",
    );
  });

  it("returns null for other schemes", () => {
    expect(externalLinkTarget("javascript:alert(1)")).toBeNull();
    expect(externalLinkTarget("file:///C:/")).toBeNull();
    expect(externalLinkTarget("ms-settings:")).toBeNull();
    expect(externalLinkTarget("garbage")).toBeNull();
  });
});

describe("isAllowedNavigation with a non-http app origin", () => {
  it("rejects opaque and non-http(s) origins", () => {
    expect(isAllowedNavigation("data:text/html,x", "data:text/html,y")).toBe(
      false,
    );
    expect(isAllowedNavigation("file:///a", "file:///b")).toBe(false);
    expect(isAllowedNavigation("about:blank", "about:blank")).toBe(false);
  });
});
