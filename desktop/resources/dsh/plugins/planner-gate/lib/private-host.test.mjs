// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { checkFetchUrl, isPrivateHost } from "./private-host.js";

// The same rules as the proxy's isBlockedFetchHost (src/server/proxy/llm-proxy.ts).
describe("isPrivateHost", () => {
  it.each([
    "127.0.0.1",
    "localhost",
    "LOCALHOST.",
    "app.localhost",
    "[::1]",
    "::1",
    "169.254.169.254",
    "10.0.0.5",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "[fc00::1]",
    "fd00::1",
    "[fe80::1]",
    "fe80::1%12",
    "[::ffff:127.0.0.1]",
    "::ffff:7f00:1",
    "[::]",
    "224.0.0.1",
    "239.255.255.255",
    "240.0.0.1",
    "255.255.255.255",
    "198.18.0.1",
    "198.19.255.255",
    "[ff02::1]",
    "[fec0::1]",
    "[2002:7f00:1::]",
    "[2002:a9fe:a9fe::1]",
    "[::ffff:0:127.0.0.1]",
    "[::ffff:0:10.0.0.1]",
    "[64:ff9b::7f00:1]",
    "[::127.0.0.1]",
    "[not:a:valid::v6::]",
  ])("blocks %s", (host) => {
    expect(isPrivateHost(host)).toBe(true);
  });

  it.each([
    "http://127.0.0.1:3000/mcp",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://0177.0.0.1/",
    "http://127.1/",
    "http://[::ffff:127.0.0.1]/",
  ])("blocks the hostname new URL makes of %s", (url) => {
    expect(isPrivateHost(new URL(url).hostname)).toBe(true);
  });

  it.each([
    "example.com",
    "8.8.8.8",
    "172.32.0.1",
    "100.128.0.1",
    "[2606:4700::1111]",
    "198.20.0.1",
    "223.255.255.255",
    "[2002:0808:0808::1]",
    "2606:4700::1111",
  ])("allows %s", (host) => {
    expect(isPrivateHost(host)).toBe(false);
  });
});

describe("checkFetchUrl", () => {
  const resolvesTo = (...addresses) =>
    vi.fn(() =>
      Promise.resolve(addresses.map((address) => ({ address, family: 4 }))),
    );

  it("refuses a private literal without a DNS lookup", async () => {
    const lookup = resolvesTo("93.184.216.34");
    expect(await checkFetchUrl("http://127.0.0.1:3000/mcp", lookup)).toMatch(
      /127\.0\.0\.1/,
    );
    expect(lookup).not.toHaveBeenCalled();
  });

  it("refuses a name that resolves to a private address", async () => {
    const lookup = resolvesTo("93.184.216.34", "10.0.0.1");
    expect(await checkFetchUrl("https://intranet.example/", lookup)).toMatch(
      /10\.0\.0\.1/,
    );
    expect(lookup).toHaveBeenCalledWith("intranet.example", {
      all: true,
      verbatim: true,
    });
  });

  it("allows a name that resolves only to public addresses", async () => {
    expect(
      await checkFetchUrl("https://example.com/a", resolvesTo("93.184.216.34")),
    ).toBeUndefined();
  });

  it("leaves unresolvable names and malformed URLs to the tool", async () => {
    const fails = vi.fn(() => Promise.reject(new Error("ENOTFOUND")));
    expect(await checkFetchUrl("https://nx.example/", fails)).toBeUndefined();
    expect(await checkFetchUrl("not a url", fails)).toBeUndefined();
    expect(await checkFetchUrl(undefined, fails)).toBeUndefined();
  });
});
