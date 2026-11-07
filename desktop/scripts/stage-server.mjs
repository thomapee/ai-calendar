// Assembles desktop/build/server from the Next standalone output.
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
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

function copy(from, to) {
  if (!existsSync(from)) return;
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
}

/**
 * Copies the standalone tree. cpSync follows Windows links, so links are
 * recreated by hand: pnpm's node_modules links are absolute and point into
 * .next/standalone, and are re-pointed relatively inside the staged copy.
 */
function copyTree(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isSymbolicLink()) {
      const target = path.resolve(src, readlinkSync(from));
      const rel = path.relative(standalone, target);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error(`Link ${from} points outside the standalone output.`);
      }
      symlinkSync(path.relative(dst, path.join(out, rel)), to, "dir");
    } else if (entry.isDirectory()) {
      copyTree(from, to);
    } else {
      copyFileSync(from, to);
    }
  }
}

try {
  rmSync(out, { recursive: true, force: true });
  copyTree(standalone, out);
  copy(path.join(root, ".next", "static"), path.join(out, ".next", "static"));
  copy(path.join(root, "public"), path.join(out, "public"));
  copy(path.join(root, "drizzle"), path.join(out, "drizzle"));
  copy(
    path.join(root, "desktop", "server-entry.cjs"),
    path.join(out, "server-entry.cjs"),
  );
} catch (err) {
  if (err && (err.code === "EPERM" || err.code === "EACCES")) {
    console.error(
      "Could not create symlinks while staging the server. Enable Windows Developer Mode " +
        "(Settings > System > For developers) and run the build again.",
    );
  } else {
    console.error(err);
  }
  process.exit(1);
}
console.log(`Staged server at ${out}`);
