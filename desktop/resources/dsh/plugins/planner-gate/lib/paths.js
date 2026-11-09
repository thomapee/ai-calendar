// Path resolution for the gate: where a write really lands, compared the way Windows compares.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** The value of an environment variable, matched case-insensitively as Windows does. */
function lookup(env, name) {
  const wanted = name.toUpperCase();
  for (const [key, value] of Object.entries(env))
    if (key.toUpperCase() === wanted && typeof value === "string") return value;
  return undefined;
}

/**
 * Expands `%VAR%`, `$env:VAR`, `${env:VAR}` and a leading `~`. Unknown variables stay as written.
 * dsh's write tool expands only `~`; expanding the rest too is conservative, since a shell or a
 * later step might.
 * @param {string} p
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function expandVars(p, env) {
  const sub = (match, name) => lookup(env, name) ?? match;
  const expanded = p
    .replace(/\$\{env:([^}]+)\}/gi, sub)
    .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, sub)
    .replace(/%([^%\\/]+)%/g, sub);
  return /^~(?=$|[\\/])/.test(expanded)
    ? path.join(homedir(), expanded.slice(1))
    : expanded;
}

/** Drops a `\\?\` or `\\.\` device prefix (`\\?\UNC\` becomes `\\`). */
function stripDevicePrefix(p) {
  if (/^\\\\[?.]\\UNC\\/i.test(p)) return "\\\\" + p.slice(8);
  return /^\\\\[?.]\\/.test(p) ? p.slice(4) : p;
}

/**
 * Where a path really points: expanded, made absolute against `cwd`, and with its nearest
 * existing ancestor replaced by that ancestor's `realpathSync.native`, so junctions, symlinks
 * and 8.3 short names resolve. The missing rest is appended as spelled.
 * @param {string} p
 * @param {string} cwd
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveTarget(p, cwd, env = process.env) {
  const absolute = path.resolve(
    stripDevicePrefix(cwd),
    stripDevicePrefix(expandVars(String(p), env)),
  );
  const missing = [];
  let dir = absolute;
  for (;;) {
    try {
      return path.join(realpathSync.native(dir), ...missing);
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return absolute;
      missing.unshift(path.basename(dir));
      dir = parent;
    }
  }
}

/** Comparison key: no device prefix, backslashes, no trailing separator, lower case. */
function key(p) {
  return stripDevicePrefix(path.resolve(p))
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

/**
 * Whether `target` is `dir` or inside it, case-insensitively. Both should already be resolved.
 * @param {string} target
 * @param {string | undefined} dir
 * @returns {boolean}
 */
export function isInside(target, dir) {
  if (!dir) return false;
  const t = key(target);
  const d = key(dir);
  return t === d || t.startsWith(d + path.sep);
}
