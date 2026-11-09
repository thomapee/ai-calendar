// Checks every dsh internal the planner relies on (desktop/resources/dsh/INTERNALS.md) against
// the staged dsh (desktop/build/dsh), then runs `gen-zh-tw.mjs --check` and
// `gen-dsh-overlay.mjs --check`. `pnpm desktop:package` runs it after staging: a dsh upgrade
// that drops a literal, a row or a preset plugin, or that changes the locale key set, fails the
// packaging step instead of shipping a silently broken agent tab.
//
// usage: node desktop/scripts/dsh-internals-check.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, "..");
const RESOURCES = path.join(DESKTOP, "resources", "dsh");
const STAGED_MODULES = path.join(DESKTOP, "build", "dsh", "node_modules");
const STAGED_NODE = path.join(DESKTOP, "build", "node", "node.exe");
const DSH_BIN = path.join(
  STAGED_MODULES,
  "@deepseek-ai",
  "dsh",
  "lib",
  "bin.js",
);

const code = (cell) => /^`(.+)`$/.exec(cell)?.[1] ?? null;

/**
 * The machine-checkable rows of INTERNALS.md: `literals` (package, file, literal), `rows`
 * (dump-row id, and whether the overlay disables it) and `presetPlugins` (id, and whether the
 * overlay removes it).
 */
export function parseInternals(markdown) {
  const literals = [];
  const rows = [];
  const presetPlugins = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line
      .slice(1, line.endsWith("|") ? -1 : undefined)
      .split("|")
      .map((c) => c.trim());
    if (cells[0] === "dump-row" && code(cells[1] ?? "")) {
      rows.push({
        id: code(cells[1]),
        disabled: /^disabled\b/.test(cells[2] ?? ""),
      });
    } else if (cells[0] === "preset-plugin" && code(cells[1] ?? "")) {
      presetPlugins.push({
        id: code(cells[1]),
        removed: /^removed\b/.test(cells[2] ?? ""),
      });
    } else if (cells.length >= 3 && code(cells[0]) && code(cells[1])) {
      const literal = code(cells[2]);
      if (literal)
        literals.push({ pkg: code(cells[0]), file: code(cells[1]), literal });
    }
  }
  return { literals, rows, presetPlugins };
}

/** The lines of the top-level `- id: <id>` row in a `--dump-config` output, or null. */
export function rowBlock(dump, id) {
  const lines = dump.split(/\r?\n/);
  const start = lines.indexOf(`- id: ${id}`);
  if (start < 0) return null;
  let end = start + 1;
  while (
    end < lines.length &&
    !lines[end].startsWith("- id: ") &&
    !lines[end].startsWith("# ")
  )
    end++;
  return lines.slice(start, end);
}

const hasPresetPlugin = (dump, id) =>
  (rowBlock(dump, "preset-standard") ?? []).includes(`      - id: ${id}`);

/** Every failure, as one line each; empty when all rows hold. */
export function checkInternals(
  { literals, rows, presetPlugins },
  { readFile, baseDump, overlayDump },
) {
  const failures = [];
  if (literals.length === 0 || rows.length === 0 || presetPlugins.length === 0)
    failures.push(
      `INTERNALS.md parsed to ${literals.length} literals, ${rows.length} rows, ${presetPlugins.length} preset plugins; every table must have rows`,
    );
  for (const { pkg, file, literal } of literals) {
    const text = readFile(pkg, file);
    if (text === null) failures.push(`file-literal: ${pkg}/${file} is missing`);
    else if (!text.includes(literal))
      failures.push(`file-literal: ${pkg}/${file} no longer has ${literal}`);
  }
  for (const { id, disabled } of rows) {
    if (!rowBlock(baseDump, id))
      failures.push(`dump-row: ${id} is not in dsh's --dump-config`);
    const patched = rowBlock(overlayDump, id);
    if (!patched)
      failures.push(`dump-row: ${id} is not in the dump with the overlay`);
    else if (disabled && !patched.includes("  disabled: true"))
      failures.push(`dump-row: the overlay no longer disables ${id}`);
  }
  for (const { id, removed } of presetPlugins) {
    if (!hasPresetPlugin(baseDump, id))
      failures.push(`preset-plugin: preset-standard has no ${id}`);
    if (removed && hasPresetPlugin(overlayDump, id))
      failures.push(`preset-plugin: the overlay no longer removes ${id}`);
    if (!removed && !hasPresetPlugin(overlayDump, id))
      failures.push(`preset-plugin: ${id} is missing with the overlay`);
  }
  return failures;
}

/** `dsh --profile web --dump-config` from the staged dsh with a throwaway home. */
function dumpConfig(extraArgs) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "planner-internals-"));
  const mk = (n) => {
    const p = path.join(tmp, n);
    fs.mkdirSync(p);
    return fs.realpathSync.native(p);
  };
  try {
    const res = spawnSync(
      STAGED_NODE,
      [DSH_BIN, "--profile", "web", ...extraArgs, "--dump-config"],
      {
        cwd: mk("cwd"),
        env: {
          SystemRoot: process.env.SystemRoot,
          PATH: process.env.PATH,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          USERPROFILE: process.env.USERPROFILE,
          DSH_HOME: mk("home"),
          DSH_AGENTS_HOME: mk("agents"),
          DSH_TELEMETRY_DISABLED: "1",
        },
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      },
    );
    if (res.status !== 0)
      throw new Error(
        `dsh --dump-config ${extraArgs.join(" ")} failed (${res.status}): ${res.stderr || res.error}`,
      );
    return res.stdout;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}

function runCheck(script) {
  const res = spawnSync(
    process.execPath,
    [path.join(HERE, script), "--check"],
    {
      encoding: "utf8",
      windowsHide: true,
    },
  );
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
  return { ok: res.status === 0, out };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  for (const [file, fix] of [
    [STAGED_NODE, "pnpm desktop:fetch-node"],
    [DSH_BIN, "pnpm desktop:stage-dsh"],
  ]) {
    if (!fs.existsSync(file)) {
      console.error(`missing ${file}; run \`${fix}\` first`);
      process.exit(2);
    }
  }
  const internals = parseInternals(
    fs.readFileSync(path.join(RESOURCES, "INTERNALS.md"), "utf8"),
  );
  const failures = checkInternals(internals, {
    readFile: (pkg, file) => {
      const p = path.join(
        STAGED_MODULES,
        ...pkg.split("/"),
        ...file.split("/"),
      );
      return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
    },
    baseDump: dumpConfig([]),
    overlayDump: dumpConfig([
      "--patch",
      path.join(RESOURCES, "planner.patch.yml"),
    ]),
  });
  console.log(
    `INTERNALS.md: ${internals.literals.length} literals, ${internals.rows.length} rows, ${internals.presetPlugins.length} preset plugins checked`,
  );
  for (const script of ["gen-zh-tw.mjs", "gen-dsh-overlay.mjs"]) {
    const { ok, out } = runCheck(script);
    console.log(
      `${script} --check: ${ok ? "ok" : "FAILED"}${out ? ` (${out})` : ""}`,
    );
    if (!ok) failures.push(`${script} --check failed`);
  }
  for (const failure of failures) console.error(`FAIL ${failure}`);
  if (failures.length > 0) {
    console.error(
      `${failures.length} dsh internal(s) no longer hold; see desktop/resources/dsh/INTERNALS.md`,
    );
    process.exit(1);
  }
  console.log("dsh internals hold");
}
