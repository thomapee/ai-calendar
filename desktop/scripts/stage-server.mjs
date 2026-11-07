// Assembles desktop/build/server from the Next standalone output.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

/** Throws if `dir` holds a `.data` directory or any `*.db` file (personal data). */
function assertNoPersonalData(dir) {
  for (const entry of readdirSync(dir, {
    withFileTypes: true,
    recursive: true,
  })) {
    if (entry.name === ".data" || /\.db(-wal|-shm)?$/.test(entry.name)) {
      throw new Error(
        `Refusing to stage: found ${path.join(entry.parentPath, entry.name)}. ` +
          "The server bundle must not contain a database or a .data directory.",
      );
    }
  }
}

function copy(from, to) {
  if (!existsSync(from)) return;
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, dereference: true });
}

/**
 * Standalone's pnpm layout relies on links (absolute, into .next/standalone).
 * After copying them as real directories, the packages pnpm hoisted into
 * node_modules/.pnpm/node_modules are moved next to `next` so Node's normal
 * upward lookup still finds them, and the duplicate .pnpm store is dropped.
 */
function flattenPnpm(nodeModules) {
  const pnpm = path.join(nodeModules, ".pnpm");
  const hoisted = path.join(pnpm, "node_modules");
  if (!existsSync(hoisted)) return;
  for (const entry of readdirSync(hoisted, { withFileTypes: true })) {
    const scoped = entry.name.startsWith("@");
    const names = scoped
      ? readdirSync(path.join(hoisted, entry.name)).map((n) =>
          path.join(entry.name, n),
        )
      : [entry.name];
    for (const name of names) {
      const target = path.join(nodeModules, name);
      if (existsSync(target)) continue;
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(path.join(hoisted, name), target);
    }
  }
  rmSync(pnpm, { recursive: true, force: true });
}

try {
  assertNoPersonalData(standalone);
  rmSync(out, { recursive: true, force: true });
  cpSync(standalone, out, { recursive: true, dereference: true });
  flattenPnpm(path.join(out, "node_modules"));
  copy(path.join(root, ".next", "static"), path.join(out, ".next", "static"));
  copy(path.join(root, "public"), path.join(out, "public"));
  copy(path.join(root, "drizzle"), path.join(out, "drizzle"));
  copy(
    path.join(root, "desktop", "server-entry.cjs"),
    path.join(out, "server-entry.cjs"),
  );
  assertNoPersonalData(out);
} catch (err) {
  console.error(
    `Staging the server failed${err.path ? ` at ${err.path}` : ""}:`,
    err.message ?? err,
  );
  process.exit(1);
}
console.log(`Staged server at ${out}`);
