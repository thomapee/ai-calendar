// Installs the pinned dsh runtime outside the repo and assembles desktop/build/dsh.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PATH_BUDGET_INSTALL_ROOT,
  checkPathBudget,
  longestRelativePath,
} from "./dsh-stage-lib.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const source = path.join(root, "desktop", "dsh-runtime");
const out = path.join(root, "desktop", "build", "dsh");
const localAppData =
  process.env.LOCALAPPDATA ??
  path.join(process.env.USERPROFILE ?? "", "AppData", "Local");
// Outside the repo and the root pnpm workspace, so the root lockfile is never touched.
const work = path.join(localAppData, "student-planner-build", "dsh-runtime");

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const countFiles = (dir) => {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    n += e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1;
  }
  return n;
};

const lockfile = "pnpm-lock.yaml";
const firstRun = !existsSync(path.join(source, lockfile));
mkdirSync(work, { recursive: true });
for (const name of ["package.json", "pnpm-workspace.yaml", lockfile]) {
  if (existsSync(path.join(source, name))) {
    copyFileSync(path.join(source, name), path.join(work, name));
  }
}

// One command string: pnpm is a .cmd shim on Windows and needs the shell.
const install = spawnSync(
  `pnpm install${firstRun ? "" : " --frozen-lockfile"}`,
  { cwd: work, stdio: "inherit", shell: true },
);
if (install.status !== 0) fail("pnpm install of the dsh runtime failed.");
if (firstRun) {
  copyFileSync(path.join(work, lockfile), path.join(source, lockfile));
  console.log(`Wrote ${path.join("desktop", "dsh-runtime", lockfile)}`);
}

const modules = path.join(work, "node_modules");
if (!existsSync(path.join(modules, "@deepseek-ai", "dsh", "package.json"))) {
  fail("The install is missing @deepseek-ai/dsh.");
}

const longest = longestRelativePath(modules);
const overBudget = checkPathBudget(
  PATH_BUDGET_INSTALL_ROOT,
  // The staged tree keeps the node_modules folder name in front of every path.
  {
    path: path.join("node_modules", longest.path),
    length: "node_modules".length + 1 + longest.length,
  },
);
if (overBudget) fail(overBudget);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(modules, path.join(out, "node_modules"), { recursive: true });

console.log(
  `Staged dsh at ${out}: ${countFiles(out)} files, longest relative path ${
    "node_modules".length + 1 + longest.length
  } characters`,
);
