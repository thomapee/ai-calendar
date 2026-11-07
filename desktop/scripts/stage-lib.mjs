// Dependency-graph helpers for stage-server.mjs (plain ESM so node runs them directly).
import { createRequire } from "node:module";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import path from "node:path";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Lists package names in a node_modules dir, expanding @scopes. */
function entryNames(nm) {
  const names = [];
  for (const e of readdirSync(nm, { withFileTypes: true })) {
    if (e.name === ".pnpm" || e.name === ".bin") continue;
    if (e.name.startsWith("@")) {
      for (const c of readdirSync(path.join(nm, e.name))) {
        names.push(`${e.name}/${c}`);
      }
    } else {
      names.push(e.name);
    }
  }
  return names;
}

const isLink = (p) => lstatSync(p).isSymbolicLink();

function versionAt(dir) {
  return readJson(path.join(realpathSync(dir), "package.json")).version;
}

/**
 * Reads the pnpm layout of a standalone node_modules.
 * packages: every traced package with its own directory and the exact version
 * pnpm linked for each dependency. preferred: the version each name had at the
 * top level or in pnpm's hoisted dir (what plain upward lookup used to find).
 */
export function readStore(standaloneNm) {
  const store = path.join(standaloneNm, ".pnpm");
  const packages = [];
  for (const id of readdirSync(store)) {
    if (id === "node_modules") continue;
    const nm = path.join(store, id, "node_modules");
    if (!existsSync(nm)) continue;
    const own = [];
    const deps = {};
    for (const name of entryNames(nm)) {
      const dir = path.join(nm, ...name.split("/"));
      if (isLink(dir)) deps[name] = versionAt(dir);
      else own.push({ name, dir });
    }
    for (const { name, dir } of own) {
      packages.push({ name, version: versionAt(dir), dir, deps });
    }
  }
  const preferred = {};
  const hoisted = path.join(store, "node_modules");
  for (const base of [standaloneNm, hoisted]) {
    if (!existsSync(base)) continue;
    for (const name of entryNames(base)) {
      const dir = path.join(base, ...name.split("/"));
      if (!isLink(dir)) {
        if (base === standaloneNm) {
          throw new Error(`Unexpected real package in standalone: ${dir}`);
        }
        continue;
      }
      preferred[name] ??= versionAt(dir);
    }
  }
  return { packages, preferred };
}

/**
 * Decides where each package lives in a flat node_modules.
 * top: name -> version placed at the top level. nested: versions that differ
 * from the top-level one and must sit inside the dependent's own node_modules.
 * Throws, naming both versions, whenever a correct placement is not possible.
 */
export function planPlacement(packages, preferred) {
  const versions = new Map();
  for (const p of packages) {
    if (!versions.has(p.name)) versions.set(p.name, new Set());
    versions.get(p.name).add(p.version);
  }
  const top = {};
  for (const [name, set] of versions) {
    const want = preferred[name];
    if (set.size === 1) top[name] = [...set][0];
    else if (want && set.has(want)) top[name] = want;
    else {
      throw new Error(
        `Cannot pick a top-level version of ${name}: ${[...set].join(" and ")}.`,
      );
    }
  }
  const nested = [];
  const seen = new Set();
  for (const p of packages) {
    const key = `${p.name}@${p.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [dep, version] of Object.entries(p.deps)) {
      if (!versions.has(dep)) continue;
      if (!versions.get(dep).has(version)) {
        throw new Error(
          `${key} needs ${dep}@${version}, which was not traced.`,
        );
      }
      if (top[dep] === version) continue;
      if (top[p.name] !== p.version) {
        throw new Error(
          `${key} is itself nested and needs ${dep}@${version} (top level has ${top[dep]}).`,
        );
      }
      nested.push({ dependent: key, dep, version });
    }
  }
  return { top, nested };
}

/** Every directory holding a package.json under nm, including nested node_modules. */
export function listPackageDirs(nm) {
  const found = [];
  if (!existsSync(nm)) return found;
  for (const name of entryNames(nm)) {
    const dir = path.join(nm, ...name.split("/"));
    if (!existsSync(path.join(dir, "package.json"))) continue;
    found.push(dir);
    found.push(...listPackageDirs(path.join(dir, "node_modules")));
  }
  return found;
}

/**
 * Resolves every recorded dependency from each staged package's own directory
 * (Node's lookup paths) and compares the version found with the recorded one.
 */
export function checkResolution(nmRoots, packages) {
  const recorded = new Map();
  const traced = new Set(packages.map((p) => p.name));
  for (const p of packages) recorded.set(`${p.name}@${p.version}`, p.deps);
  const errors = [];
  let packagesChecked = 0;
  let dependenciesChecked = 0;
  for (const nm of nmRoots) {
    for (const dir of listPackageDirs(nm)) {
      const { name, version } = readJson(path.join(dir, "package.json"));
      const deps = recorded.get(`${name}@${version}`);
      if (!deps) continue;
      packagesChecked += 1;
      const lookup = createRequire(path.join(dir, "package.json"));
      for (const [dep, want] of Object.entries(deps)) {
        if (!traced.has(dep)) continue;
        dependenciesChecked += 1;
        const base = lookup.resolve
          .paths(dep)
          ?.find((p) => existsSync(path.join(p, dep, "package.json")));
        if (!base) {
          errors.push(`${name}@${version}: cannot resolve ${dep}@${want}`);
          continue;
        }
        const got = readJson(path.join(base, dep, "package.json")).version;
        if (got !== want) {
          errors.push(
            `${name}@${version}: ${dep} resolves to ${got}, expected ${want}`,
          );
        }
      }
    }
  }
  return { errors, packagesChecked, dependenciesChecked };
}

/** Throws if the app's own tree (not node_modules) holds `.data` or a `*.db` file. */
export function assertNoPersonalData(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.name === ".data" || /\.db(-wal|-shm)?$/.test(entry.name)) {
      throw new Error(
        `Refusing to stage: found ${full}. The server bundle must not contain a database or a .data directory.`,
      );
    }
    if (entry.isDirectory()) assertNoPersonalData(full);
  }
}
