// Builds build/python/: a private CPython with the packages the AI needs, for the installer.
// Usage: node scripts/fetch-python.mjs [--if-missing]
// Downloads the CPython embeddable zip from python.org (pinned SHA-256) and installs the wheels
// in build/python-requirements.txt from PyPI (pinned hashes) with a host Python's pip, used only
// as a build tool: nothing is ever installed into the host Python. Windows x64 only.
// Needs: Node 24, PowerShell, a Python 3 with pip on the build PC. Students need none of it.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const PY_VERSION = "3.15.2";
const PY_MINOR = "3.15";
const PY_ZIP = `python-${PY_VERSION}-embed-amd64.zip`;
const PY_URL = `https://www.python.org/ftp/python/${PY_VERSION}/${PY_ZIP}`;
const PY_SHA256 =
  "d012f3aa29cf07436dae8aea1fec0fd195c2612a0b059b1f915ae0afb9ad1f62";
/** What the smoke test imports with the bundled python.exe (pymupdf, not the old name fitz). */
const SMOKE_MODULES = [
  "docx",
  "pptx",
  "openpyxl",
  "pymupdf",
  "pandas",
  "matplotlib",
  "PIL",
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = path.join(root, "build");
const target = path.join(buildDir, "python");
const sitePackages = path.join(target, "Lib", "site-packages");

function log(message) {
  console.log(`[python] ${message}`);
}

function fail(message) {
  console.error(`[python] ERROR: ${message}`);
  process.exit(1);
}

function cacheDir() {
  const base = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, "ai-calendar-build")
    : path.join(root, "node_modules", ".cache", "ai-calendar-build");
  mkdirSync(base, { recursive: true });
  return base;
}

function sha256Of(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** The zip in the cache, downloaded when it is missing or its hash is wrong. */
async function fetchZip() {
  const zip = path.join(cacheDir(), PY_ZIP);
  if (existsSync(zip) && sha256Of(zip) === PY_SHA256) {
    log(`using cached ${zip}`);
    return zip;
  }
  log(`downloading ${PY_URL}`);
  const response = await fetch(PY_URL);
  if (!response.ok || !response.body) {
    fail(`download failed: HTTP ${response.status}`);
  }
  const partial = `${zip}.part`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
  const actual = sha256Of(partial);
  if (actual !== PY_SHA256) {
    rmSync(partial, { force: true });
    fail(
      `SHA-256 mismatch for ${PY_ZIP}: got ${actual}, expected ${PY_SHA256}`,
    );
  }
  renameSync(partial, zip);
  log(`verified SHA-256 ${PY_SHA256}`);
  return zip;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options });
}

function extract(zip) {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const result = run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Expand-Archive -LiteralPath $env:PY_ZIP -DestinationPath $env:PY_DEST -Force",
    ],
    { env: { ...process.env, PY_ZIP: zip, PY_DEST: target } },
  );
  if (result.status !== 0) {
    fail(`Expand-Archive failed: ${result.stderr || result.stdout}`);
  }
  const major = PY_MINOR.replace(".", "");
  // Lets site-packages be found and turns site on; the zip's own file only lists the stdlib.
  writeFileSync(
    path.join(target, `python${major}._pth`),
    `python${major}.zip\n.\nLib\\site-packages\nimport site\n`,
  );
  mkdirSync(sitePackages, { recursive: true });
  log(`extracted to ${target}`);
}

/** A host `python -m pip`, as [command, ...leading args], or null. Skips the Store alias. */
function findHostPython() {
  const candidates = [];
  candidates.push(["py", "-3"]);
  for (const name of ["python", "python3"]) {
    const found = run("where.exe", [name]);
    if (found.status !== 0) continue;
    for (const line of found.stdout.split(/\r?\n/).filter(Boolean)) {
      if (!/\\WindowsApps\\/i.test(line)) candidates.push([line.trim()]);
    }
  }
  for (const [command, ...lead] of candidates) {
    const probe = run(command, [
      ...lead,
      "-c",
      "import sys, pip; assert sys.version_info >= (3, 9); print(sys.executable)",
    ]);
    if (probe.status === 0) return { command, lead, exe: probe.stdout.trim() };
  }
  return null;
}

function installPackages() {
  const host = findHostPython();
  if (!host) {
    fail(
      "no Python 3 with pip was found. Install Python 3.9 or newer from python.org (tick " +
        '"Add python.exe to PATH" or keep the py launcher), then run `pnpm python` again. ' +
        "The Microsoft Store python alias does not count. It is only used to download " +
        "packages while building; nothing is installed into it.",
    );
  }
  log(`host python for pip: ${host.exe}`);
  const requirements = path.join(buildDir, "python-requirements.txt");
  const result = spawnSync(
    host.command,
    [
      ...host.lead,
      "-m",
      "pip",
      "install",
      "--require-hashes",
      "--no-deps",
      "--only-binary=:all:",
      "--platform",
      "win_amd64",
      "--python-version",
      PY_MINOR,
      "--implementation",
      "cp",
      "--no-compile",
      "--no-input",
      "--disable-pip-version-check",
      "--target",
      sitePackages,
      "-r",
      requirements,
    ],
    { stdio: "inherit", env: { ...process.env, PYTHONUTF8: "1" } },
  );
  if (result.status !== 0) fail("pip install failed (see the output above)");
}

/** Removes what the AI never needs; returns the number of bytes freed. */
function strip() {
  let freed = 0;
  const size = (p) => statSync(p).size;
  function removeFile(p) {
    freed += size(p);
    rmSync(p);
  }
  function removeTree(p) {
    freed += treeSize(p);
    rmSync(p, { recursive: true, force: true });
  }
  function treeSize(dir) {
    let total = 0;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      total += entry.isDirectory() ? treeSize(p) : size(p);
    }
    return total;
  }
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "tests" || entry.name === "__pycache__")
          removeTree(p);
        else walk(p);
      } else if (entry.name.endsWith(".pyi")) {
        removeFile(p);
      } else if (
        dir.endsWith(".dist-info") &&
        ["RECORD", "INSTALLER", "REQUESTED"].includes(entry.name)
      ) {
        removeFile(p);
      }
    }
  }
  walk(sitePackages);
  // pip's console-script launchers hold the build PC's path and are useless here.
  const bin = path.join(sitePackages, "bin");
  if (existsSync(bin)) removeTree(bin);
  // C headers and import libraries for compiling against MuPDF.
  const devel = path.join(sitePackages, "pymupdf", "mupdf-devel");
  if (existsSync(devel)) removeTree(devel);
  return freed;
}

function smoke() {
  const python = path.join(target, "python.exe");
  const scratch = mkdtempSync(path.join(tmpdir(), "ai-calendar-smoke-"));
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const code = [
    "import sys",
    `import ${SMOKE_MODULES.join(", ")}`,
    "print('python', sys.version.split()[0], 'pandas', pandas.__version__, 'matplotlib', matplotlib.__version__, 'pymupdf', pymupdf.__version__)",
  ].join("\n");
  const result = run(python, ["-c", code], {
    // A minimal env, as on a PC with nothing installed; no bytecode so nothing is written
    // beside python.exe (it would end up in the installer).
    env: {
      SystemRoot: systemRoot,
      PATH: path.join(systemRoot, "System32"),
      PYTHONNOUSERSITE: "1",
      PYTHONDONTWRITEBYTECODE: "1",
      MPLCONFIGDIR: scratch,
    },
  });
  rmSync(scratch, { recursive: true, force: true });
  if (result.status !== 0) {
    fail(`smoke test failed:\n${result.stdout}${result.stderr}`);
  }
  log(`smoke test passed: ${result.stdout.trim()}`);
}

function folderSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? folderSize(p) : statSync(p).size;
  }
  return total;
}

async function main() {
  if (process.platform !== "win32") fail("this only builds for Windows");
  if (
    process.argv.includes("--if-missing") &&
    existsSync(path.join(target, "python.exe"))
  ) {
    log(`${target} already exists, nothing to do`);
    return;
  }
  const zip = await fetchZip();
  extract(zip);
  installPackages();
  const freed = strip();
  log(
    `stripped ${(freed / 1048576).toFixed(1)} MB (tests, .pyi, launchers, headers)`,
  );
  copyFileSync(
    path.join(target, "python.exe"),
    path.join(target, "python3.exe"),
  );
  copyFileSync(
    path.join(buildDir, "matplotlibrc"),
    path.join(target, "matplotlibrc"),
  );
  log("added python3.exe and matplotlibrc");
  smoke();
  log(`done: ${target} is ${(folderSize(target) / 1048576).toFixed(0)} MB`);
}

await main();
