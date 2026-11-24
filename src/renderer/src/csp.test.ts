/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import html from "../index.html?raw";

/** The renderer's Content-Security-Policy, as index.html sets it. */
function csp(): Map<string, string[]> {
  const content = /Content-Security-Policy"\s+content="([^"]+)"/.exec(
    html,
  )?.[1];
  if (!content) throw new Error("no CSP in index.html");
  return new Map(
    content.split(";").map((d) => {
      const [name = "", ...values] = d.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

describe("content security policy", () => {
  it("shows previews of images pasted into the message box (blob: URLs)", () => {
    expect(csp().get("img-src")).toContain("blob:");
  });

  it("still runs no script from anywhere but the app", () => {
    expect(csp().get("default-src")).toEqual(["'self'"]);
    expect(csp().has("script-src")).toBe(false);
  });

  it("allows no plugins, no foreign <base> and no form posts", () => {
    expect(csp().get("object-src")).toEqual(["'none'"]);
    expect(csp().get("base-uri")).toEqual(["'self'"]);
    expect(csp().get("form-action")).toEqual(["'none'"]);
  });
});
