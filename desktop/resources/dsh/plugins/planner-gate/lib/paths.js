// Path resolution for the gate: where a write really lands, resolved the way dsh's local
// filesystem resolves it (dsh-fs-local/lib/index.js:157-171 and its realpath ancestor walk),
// compared the way Windows compares.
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
 * Expands `%VAR%`, `$env:VAR` and `${env:VAR}` anywhere. dsh does not do this; the gate uses it
 * only for an extra, stricter candidate. Unknown variables stay as written.
 * @param {string} p
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function expandVars(p, env) {
  const sub = (match, name) => lookup(env, name) ?? match;
  return p
    .replace(/\$\{env:([^}]+)\}/gi, sub)
    .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, sub)
    .replace(/%([^%\\/]+)%/g, sub);
}

/** dsh's expandHomePrefix: `~`, `~/` and `~\` only. */
function expandHome(p) {
  return p === "~" || p.startsWith("~/") || p.startsWith("~\\")
    ? `${homedir()}${p.slice(1)}`
    : p;
}

/** A drive-absolute (`C:\`) or UNC/device (`\\`) path, which needs no working directory. */
function fullyQualified(p) {
  return /^[a-z]:[\\/]/i.test(p) || /^[\\/]{2}/.test(p);
}

/**
 * Where dsh's write lands: a leading `~` expanded, `path.resolve(cwd, p)`, then the nearest
 * existing ancestor replaced by its `realpathSync.native` (junctions, symlinks, 8.3 names and
 * `\\?\` / `GLOBALROOT` / `Volume{}` spellings canonicalize there), the missing rest appended.
 * @param {string} p
 * @param {string | undefined} cwd - the session's working directory; unknown when undefined.
 * @returns {string | null} null when the target cannot be placed: a relative path with an
 *   unknown working directory, or a `\\` (UNC or device) path that realpath does not turn
 *   into a drive path.
 */
export function resolveTarget(p, cwd) {
  const spelled = expandHome(String(p));
  if (cwd === undefined && !fullyQualified(spelled)) return null;
  const absolute =
    cwd === undefined ? path.resolve(spelled) : path.resolve(cwd, spelled);
  const missing = [];
  let dir = absolute;
  let resolved = absolute;
  for (;;) {
    try {
      resolved = path.join(realpathSync.native(dir), ...missing);
      break;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      missing.unshift(path.basename(dir));
      dir = parent;
    }
  }
  return /^[\\/]{2}/.test(resolved) ? null : resolved;
}

/**
 * The places a write might land: dsh's own resolution first, then the env-expanded spelling
 * when it differs. A null entry is a target that cannot be placed.
 * @param {string} p
 * @param {string | undefined} cwd
 * @param {Record<string, string | undefined>} env
 * @returns {(string | null)[]}
 */
export function targetCandidates(p, cwd, env) {
  const literal = String(p);
  const expanded = expandVars(literal, env);
  const out = [resolveTarget(literal, cwd)];
  if (expanded !== literal) out.push(resolveTarget(expanded, cwd));
  return out;
}

/** Comparison key: absolute, no trailing separator, lower case. */
function key(p) {
  return path
    .resolve(p)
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
