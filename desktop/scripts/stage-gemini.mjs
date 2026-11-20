// Installs the pinned Gemini CLI outside the repo and copies only its package.json and
// self-contained bundle/ to desktop/build/gemini.
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkStagedGemini } from "./stage-gemini-lib.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const source = path.join(root, "desktop", "gemini-runtime");
const out = path.join(root, "desktop", "build", "gemini");
const localAppData =
  process.env.LOCALAPPDATA ??
  path.join(process.env.USERPROFILE ?? "", "AppData", "Local");
// Outside the repo and the root pnpm workspace, so the root lockfile is never touched.
const work = path.join(localAppData, "student-planner-build", "gemini-runtime");

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const lockfile = "pnpm-lock.yaml";
const firstRun = !existsSync(path.join(source, lockfile));
mkdirSync(work, { recursive: true });
for (const name of ["package.json", "pnpm-workspace.yaml", lockfile]) {
  if (existsSync(path.join(source, name))) {
    copyFileSync(path.join(source, name), path.join(work, name));
  }
}

// No install scripts and no optional deps: node-pty and keytar are neither built nor shipped.
// One command string: pnpm is a .cmd shim on Windows and needs the shell.
const install = spawnSync(
  `pnpm install --no-optional --ignore-scripts${firstRun ? "" : " --frozen-lockfile"}`,
  { cwd: work, stdio: "inherit", shell: true },
);
if (install.status !== 0) fail("pnpm install of Gemini CLI failed.");
if (firstRun) {
  copyFileSync(path.join(work, lockfile), path.join(source, lockfile));
  console.log(`Wrote ${path.join("desktop", "gemini-runtime", lockfile)}`);
}

const pkg = path.join(work, "node_modules", "@google", "gemini-cli");
if (!existsSync(path.join(pkg, "package.json"))) {
  fail("The install is missing @google/gemini-cli.");
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyFileSync(path.join(pkg, "package.json"), path.join(out, "package.json"));
cpSync(path.join(pkg, "bundle"), path.join(out, "bundle"), {
  recursive: true,
  dereference: true,
});

const problem = checkStagedGemini(out);
if (problem) fail(problem);
console.log(`Staged Gemini CLI at ${out}`);
