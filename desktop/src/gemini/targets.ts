// Path resolution for agent writes: where a write really lands, compared the way Windows
// compares. A TypeScript port of the old agent's write-path rules (same behaviour); `isInside` is
// `workspace.ts`'s.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The value of an environment variable, matched case-insensitively as Windows does. */
export function lookupEnv(
  env: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const wanted = name.toUpperCase();
  for (const [key, value] of Object.entries(env))
    if (key.toUpperCase() === wanted && typeof value === "string") return value;
  return undefined;
}

/**
 * Expands `%VAR%`, `$env:VAR` and `${env:VAR}` anywhere. Gemini CLI does not do this for a
 * write; the rules use it only for an extra, stricter candidate. Unknown variables stay as
 * written.
 */
export function expandVars(
  p: string,
  env: Record<string, string | undefined>,
): string {
  const sub = (match: string, name: string) => lookupEnv(env, name) ?? match;
  return p
    .replace(/\$\{env:([^}]+)\}/gi, sub)
    .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, sub)
    .replace(/%([^%\\/]+)%/g, sub);
}

/** `~`, `~/` and `~\` only. */
function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") || p.startsWith("~\\")
    ? `${os.homedir()}${p.slice(1)}`
    : p;
}

/** A drive-absolute (`C:\`) or UNC/device (`\\`) path, which needs no working directory. */
function fullyQualified(p: string): boolean {
  return /^[a-z]:[\\/]/i.test(p) || /^[\\/]{2}/.test(p);
}

/**
 * Where a write lands: a leading `~` expanded, `path.resolve(cwd, p)`, then the nearest
 * existing ancestor replaced by its `realpathSync.native` (junctions, symlinks, 8.3 names and
 * `\\?\` / `GLOBALROOT` / `Volume{}` spellings canonicalize there), the missing rest appended.
 * @param cwd the session's working directory; unknown when undefined.
 * @returns null when the target cannot be placed: a relative path with an unknown working
 *   directory, or a `\\` (UNC or device) path that realpath does not turn into a drive path.
 */
export function resolveTarget(
  p: string,
  cwd: string | undefined,
): string | null {
  const spelled = expandHome(String(p));
  if (cwd === undefined && !fullyQualified(spelled)) return null;
  const absolute =
    cwd === undefined ? path.resolve(spelled) : path.resolve(cwd, spelled);
  const missing: string[] = [];
  let dir = absolute;
  let resolved = absolute;
  for (;;) {
    try {
      resolved = path.join(fs.realpathSync.native(dir), ...missing);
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
 * The places a write might land: the literal resolution first, then the env-expanded spelling
 * when it differs. A null entry is a target that cannot be placed.
 */
export function targetCandidates(
  p: string,
  cwd: string | undefined,
  env: Record<string, string | undefined>,
): (string | null)[] {
  const literal = String(p);
  const expanded = expandVars(literal, env);
  const out = [resolveTarget(literal, cwd)];
  if (expanded !== literal) out.push(resolveTarget(expanded, cwd));
  return out;
}
