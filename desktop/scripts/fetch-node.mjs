// Downloads the pinned Node for Windows, verifies it and extracts node.exe to desktop/build/node.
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
const ZIP = `node-${VERSION}-win-x64.zip`;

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

mkdirSync(cache, { recursive: true });
const zip = path.join(cache, ZIP);
const sums = (await download("SHASUMS256.txt")).toString("utf8");
const expected = sums
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/))
  .find(([, name]) => name === ZIP)?.[0];
if (!expected) fail(`SHASUMS256.txt has no entry for ${ZIP}.`);

if (!existsSync(zip) || sha256(zip) !== expected) {
  console.log(`Downloading ${ZIP}`);
  // Verify a temp file first so a bad download never replaces the cached zip.
  const partial = `${zip}.partial`;
  writeFileSync(partial, await download(ZIP));
  if (sha256(partial) !== expected) {
    rmSync(partial, { force: true });
    fail(`Hash mismatch for ${ZIP}; expected ${expected}.`);
  }
  renameSync(partial, zip);
}
console.log(`Verified ${ZIP} (sha256 ${expected})`);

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
