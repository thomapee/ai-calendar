// Downloads the pinned Node for Windows, verifies it against the pinned hash and extracts
// node.exe to desktop/build/node.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "v24.20.0";
const BASE = `https://nodejs.org/dist/${VERSION}/`;
export const ZIP = `node-${VERSION}-win-x64.zip`;
/**
 * SHA-256 of ZIP, pinned so a compromised or intercepted mirror cannot pass with its own
 * SHASUMS256.txt. Taken from the zip verified against nodejs.org's SHASUMS256.txt on
 * 2026-11-09. Change it only together with VERSION.
 */
export const ZIP_SHA256 =
  "6cac9ffbca8f6a47091e4b5c772e0606049c3871cb67d900c0cedde630e545ba";

/** The failure message when a download's hash is not the pinned one, or null. */
export function hashMismatch(actual) {
  return actual === ZIP_SHA256
    ? null
    : `Hash mismatch for ${ZIP}: expected the pinned ${ZIP_SHA256}, got ${actual}. ` +
        "The download is not the pinned Node; nothing was staged.";
}

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const out = path.join(root, "desktop", "build", "node");
const localAppData =
  process.env.LOCALAPPDATA ??
  path.join(process.env.USERPROFILE ?? "", "AppData", "Local");
const cache = path.join(localAppData, "student-planner-build", "node-cache");

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const download = async (name) => {
  const res = await fetch(BASE + name);
  if (!res.ok) fail(`Download of ${BASE + name} failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};

const sha256 = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

async function main() {
  mkdirSync(cache, { recursive: true });
  const zip = path.join(cache, ZIP);
  if (!existsSync(zip) || hashMismatch(sha256(zip))) {
    console.log(`Downloading ${ZIP}`);
    // Verify a temp file first so a bad download never replaces the cached zip.
    const partial = `${zip}.partial`;
    writeFileSync(partial, await download(ZIP));
    const mismatch = hashMismatch(sha256(partial));
    if (mismatch) {
      rmSync(partial, { force: true });
      fail(mismatch);
    }
    renameSync(partial, zip);
  }
  console.log(`Verified ${ZIP} (sha256 ${ZIP_SHA256})`);

  const extractDir = path.join(cache, `extract-${VERSION}`);
  rmSync(extractDir, { recursive: true, force: true });
  mkdirSync(extractDir, { recursive: true });
  // Windows ships bsdtar as System32\tar.exe, which reads zip files. Call it by full path: a
  // GNU tar earlier on PATH (Git Bash) reads "C:" as a remote host.
  const systemTar = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "tar.exe",
  );
  const entry = `node-${VERSION}-win-x64/node.exe`;
  const tar = spawnSync(systemTar, ["-xf", zip, "-C", extractDir, entry], {
    stdio: "inherit",
  });
  if (tar.status !== 0) fail("Extracting node.exe failed.");

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyFileSync(
    path.join(extractDir, ...entry.split("/")),
    path.join(out, "node.exe"),
  );
  rmSync(extractDir, { recursive: true, force: true });
  console.log(`Staged ${path.join(out, "node.exe")}`);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
