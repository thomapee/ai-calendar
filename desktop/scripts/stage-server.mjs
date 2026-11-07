// Assembles desktop/build/server from the Next standalone output.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertNoPersonalData,
  checkResolution,
  planPlacement,
  readStore,
} from "./stage-lib.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const standalone = path.join(root, ".next", "standalone");
const out = path.join(root, "desktop", "build", "server");

if (!existsSync(path.join(standalone, "server.js"))) {
  console.error("Missing .next/standalone/server.js. Run `pnpm build` first.");
  process.exit(1);
}

const copyDeref = (from, to) => {
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, dereference: true });
};

try {
  assertNoPersonalData(standalone);
  const { packages, preferred } = readStore(
    path.join(standalone, "node_modules"),
  );
  const { top, nested } = planPlacement(packages, preferred);

  rmSync(out, { recursive: true, force: true });
  // The app tree, links followed; node_modules is rebuilt flat from the graph.
  cpSync(standalone, out, {
    recursive: true,
    dereference: true,
    filter: (src) => src !== path.join(standalone, "node_modules"),
  });
  const find = (name, version) =>
    packages.find((p) => p.name === name && p.version === version);
  for (const [name, version] of Object.entries(top)) {
    copyDeref(
      find(name, version).dir,
      path.join(out, "node_modules", ...name.split("/")),
    );
  }
  for (const { dependent, dep, version } of nested) {
    const at = dependent.lastIndexOf("@");
    copyDeref(
      find(dep, version).dir,
      path.join(
        out,
        "node_modules",
        ...dependent.slice(0, at).split("/"),
        "node_modules",
        ...dep.split("/"),
      ),
    );
  }

  for (const [from, to] of [
    [path.join(root, ".next", "static"), path.join(out, ".next", "static")],
    [path.join(root, "public"), path.join(out, "public")],
    [path.join(root, "drizzle"), path.join(out, "drizzle")],
    [
      path.join(root, "desktop", "server-entry.cjs"),
      path.join(out, "server-entry.cjs"),
    ],
  ]) {
    if (existsSync(from)) copyDeref(from, to);
  }
  assertNoPersonalData(out);

  const result = checkResolution(
    [path.join(out, "node_modules"), path.join(out, ".next", "node_modules")],
    packages,
  );
  if (result.errors.length > 0) {
    console.error(
      `Staged dependency graph is wrong:\n  ${result.errors.join("\n  ")}`,
    );
    process.exit(1);
  }
  console.log(
    `Dependency check: ${result.packagesChecked} packages, ${result.dependenciesChecked} dependencies OK`,
  );
} catch (err) {
  console.error(
    `Staging the server failed${err.path ? ` at ${err.path}` : ""}:`,
    err.message ?? err,
  );
  process.exit(1);
}
console.log(`Staged server at ${out}`);
