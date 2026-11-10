// Private-address check for web_fetch: the plugin's second layer behind the proxy's own check
// (isBlockedFetchHost in src/server/proxy/llm-proxy.ts, whose rules this ports to plain ESM).
import dns from "node:dns/promises";

/** Parses an IPv6 literal (no brackets, no zone) to eight 16-bit groups, or null if malformed. */
function parseIpv6(host) {
  let text = host;
  const tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return null;
    text =
      text.slice(0, tail.index) +
      ((a << 8) | b).toString(16) +
      ":" +
      ((c << 8) | d).toString(16);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const side = (s) => (s === "" ? [] : s.split(":"));
  const head = side(halves[0]);
  const rest = halves.length === 2 ? side(halves[1]) : [];
  const zeros = 8 - head.length - rest.length;
  if (halves.length === 2 ? zeros < 1 : zeros !== 0) return null;
  const groups = [...head, ...Array(Math.max(zeros, 0)).fill("0"), ...rest];
  const nums = groups.map((g) =>
    /^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN,
  );
  return nums.length === 8 && nums.every((n) => !Number.isNaN(n)) ? nums : null;
}

function blockedIpv4([a, b]) {
  return (
    a === 0 ||
    a >= 224 || // multicast, reserved and broadcast
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function blockedIpv6(g) {
  if (g.every((n) => n === 0)) return true; // ::
  if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 (site-local)
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  const embedded = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
  const mapped = g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff;
  const compat = g.slice(0, 6).every((n) => n === 0);
  const nat64 =
    g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0);
  const siit =
    g.slice(0, 4).every((n) => n === 0) && g[4] === 0xffff && g[5] === 0;
  if (g[0] === 0x2002) return blockedIpv4([g[1] >> 8, g[1] & 255]); // 6to4
  return (mapped || compat || nat64 || siit) && blockedIpv4(embedded);
}

/**
 * Whether a host is localhost or a loopback, private, link-local, CGNAT, benchmark, multicast,
 * reserved or unique-local address. Accepts a URL hostname (as `new URL` normalises it, so
 * decimal, hex and octal IPv4 forms are already dotted; IPv6 in brackets) or a bare address
 * from `dns.lookup` (IPv6 without brackets, possibly with a zone). Malformed IPv6 is blocked.
 * @param {string} hostname
 * @returns {boolean}
 */
export function isPrivateHost(hostname) {
  let host = String(hostname).toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) return blockedIpv4(v4.slice(1).map(Number));
  if (!host.includes(":")) return false;
  const groups = parseIpv6(host.replace(/%.*$/, ""));
  return groups === null || blockedIpv6(groups);
}

/**
 * Why a web_fetch URL must not be read, or undefined when it may be. A private literal is
 * refused without a lookup; a name is refused when any address it resolves to is private.
 * Malformed URLs and names that do not resolve are left to the tool, which reports them.
 * @param {unknown} raw - the tool's `url` argument.
 * @param {typeof dns.lookup} [lookup]
 * @returns {Promise<string | undefined>}
 */
export async function checkFetchUrl(raw, lookup = dns.lookup) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    return undefined;
  }
  const host = url.hostname;
  if (isPrivateHost(host)) return `不允許讀取本機或私人網址：${host}`;
  if (host === "" || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("["))
    return undefined; // no name to resolve
  let addresses;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    return undefined;
  }
  const bad = addresses.find((a) => isPrivateHost(a.address));
  return bad
    ? `不允許讀取本機或私人網址：${host}（${bad.address}）`
    : undefined;
}
