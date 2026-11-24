const SECOND_LEVEL = new Set([
  "edu",
  "com",
  "org",
  "gov",
  "net",
  "idv",
  "ac",
  "co",
]);

/** The registrable domain by a small heuristic: `x.fju.edu.tw` → `fju.edu.tw`, `a.b.com` → `b.com`. */
function siteOf(host: string): string {
  const labels = host.toLowerCase().split(".");
  const tld = labels[labels.length - 1] ?? "";
  const second = labels[labels.length - 2] ?? "";
  const keep = /^[a-z]{2}$/.test(tld) && SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

/**
 * Whether the login window may type the saved password into `pageUrl`: only https pages on the
 * school's own site (its SSO included) or on TronClass's own hosts.
 */
export function autoFillAllowed(pageUrl: string, baseUrl: string): boolean {
  try {
    const page = new URL(pageUrl);
    if (page.protocol !== "https:") return false;
    const host = page.hostname.toLowerCase();
    if (host.endsWith(".tronclass.com.tw")) return true;
    return siteOf(host) === siteOf(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}
