import { describe, expect, it } from "vitest";
import { checkLaunch } from "./launch-gate";

const env = { PLANNER_LAUNCH_TOKEN: "T-secret-token", PORT: "5123" };
const ok = {
  pathname: "/",
  host: "127.0.0.1:5123",
  token: "T-secret-token",
};

describe("checkLaunch", () => {
  it("allows everything when no launch token is configured", () => {
    expect(
      checkLaunch({ pathname: "/", host: "evil.test", token: null }, {}),
    ).toBe("allow");
  });

  it("allows the right token on the loopback host and port", () => {
    expect(checkLaunch(ok, env)).toBe("allow");
  });

  it("denies a missing token", () => {
    expect(checkLaunch({ ...ok, token: null }, env)).toBe("deny");
  });

  it("denies a token of the wrong length or value without throwing", () => {
    expect(checkLaunch({ ...ok, token: "short" }, env)).toBe("deny");
    expect(checkLaunch({ ...ok, token: "T-secret-token-longer" }, env)).toBe(
      "deny",
    );
    expect(checkLaunch({ ...ok, token: "X-secret-token" }, env)).toBe("deny");
  });

  it("denies other hosts, including localhost and a null host", () => {
    expect(checkLaunch({ ...ok, host: "localhost:5123" }, env)).toBe("deny");
    expect(checkLaunch({ ...ok, host: "evil.test:5123" }, env)).toBe("deny");
    expect(checkLaunch({ ...ok, host: null }, env)).toBe("deny");
  });

  it("gates static files too", () => {
    expect(
      checkLaunch({ ...ok, pathname: "/_next/static/x.js", token: null }, env),
    ).toBe("deny");
  });

  it("denies when a token is set but PORT is unset", () => {
    expect(checkLaunch(ok, { PLANNER_LAUNCH_TOKEN: "T-secret-token" })).toBe(
      "deny",
    );
  });

  it("denies an empty-string token header", () => {
    expect(checkLaunch({ ...ok, token: "" }, env)).toBe("deny");
  });

  it("denies the right host with the wrong port", () => {
    expect(checkLaunch({ ...ok, host: "127.0.0.1:9999" }, env)).toBe("deny");
  });

  it("allows everything when the launch token is an empty string (current behaviour)", () => {
    expect(
      checkLaunch(
        { pathname: "/", host: "evil.test", token: null },
        { PLANNER_LAUNCH_TOKEN: "" },
      ),
    ).toBe("allow");
  });
});
