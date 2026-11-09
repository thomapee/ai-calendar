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

  it("denies everything when the launch token is an empty string", () => {
    const empty = { PLANNER_LAUNCH_TOKEN: "", PORT: "5123" };
    expect(
      checkLaunch({ pathname: "/", host: "evil.test", token: null }, empty),
    ).toBe("deny");
    // An empty token header must not match an empty configured token.
    expect(checkLaunch({ ...ok, token: "" }, empty)).toBe("deny");
  });
});

describe("checkLaunch /mcp", () => {
  const mcp = { pathname: "/mcp", host: "127.0.0.1:5123", token: null };

  it("needs no launch token on the right host", () => {
    expect(checkLaunch(mcp, env)).toBe("allow");
  });

  it("still denies the wrong host", () => {
    expect(checkLaunch({ ...mcp, host: "evil.test:5123" }, env)).toBe("deny");
    expect(checkLaunch({ ...mcp, host: null }, env)).toBe("deny");
  });

  it("still denies everything for an empty launch token", () => {
    expect(checkLaunch(mcp, { PLANNER_LAUNCH_TOKEN: "", PORT: "5123" })).toBe(
      "deny",
    );
  });

  it("does not exempt other paths", () => {
    expect(checkLaunch({ ...mcp, pathname: "/mcp/x" }, env)).toBe("deny");
  });
});

describe("checkLaunch /llm/", () => {
  const llm = { pathname: "/llm/anthropic/v1/messages", token: null };

  it("needs no launch token on the loopback host", () => {
    expect(checkLaunch({ ...ok, ...llm }, env)).toBe("allow");
  });

  it("still enforces the loopback host", () => {
    expect(checkLaunch({ ...ok, ...llm, host: "localhost:5123" }, env)).toBe(
      "deny",
    );
    expect(checkLaunch({ ...ok, ...llm, host: "evil.test:5123" }, env)).toBe(
      "deny",
    );
    expect(checkLaunch({ ...ok, ...llm, host: null }, env)).toBe("deny");
  });

  it("does not exempt look-alike paths", () => {
    expect(checkLaunch({ ...ok, pathname: "/llm", token: null }, env)).toBe(
      "deny",
    );
    expect(checkLaunch({ ...ok, pathname: "/llmx/a", token: null }, env)).toBe(
      "deny",
    );
  });

  it("still denies everything with an empty launch token", () => {
    expect(
      checkLaunch({ ...ok, ...llm }, { ...env, PLANNER_LAUNCH_TOKEN: "" }),
    ).toBe("deny");
  });
});
