// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertNoPersonalData,
  checkResolution,
  planPlacement,
  readStore,
} from "./stage-lib.mjs";

const tmp = [];
function dir() {
  const d = mkdtempSync(path.join(os.tmpdir(), "stage-lib-"));
  tmp.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

function pkg(root, rel, name, version) {
  const d = path.join(root, rel);
  mkdirSync(d, { recursive: true });
  writeFileSync(
    path.join(d, "package.json"),
    JSON.stringify({ name, version }),
  );
  return d;
}

const p = (name, version, deps = {}) => ({ name, version, dir: "", deps });

describe("planPlacement", () => {
  it("places a single version at the top level", () => {
    const plan = planPlacement(
      [p("a", "1.0.0", { b: "2.0.0" }), p("b", "2.0.0")],
      {},
    );
    expect(plan).toEqual({ top: { a: "1.0.0", b: "2.0.0" }, nested: [] });
  });

  it("nests the conflicting version under its dependent", () => {
    const plan = planPlacement(
      [
        p("a", "1.0.0", { b: "1.0.0" }),
        p("c", "1.0.0", { b: "2.0.0" }),
        p("b", "1.0.0"),
        p("b", "2.0.0"),
      ],
      { b: "2.0.0" },
    );
    expect(plan.top.b).toBe("2.0.0");
    expect(plan.nested).toEqual([
      { dependent: "a@1.0.0", dep: "b", version: "1.0.0" },
    ]);
  });

  it("throws naming both versions when no top-level version is preferred", () => {
    expect(() => planPlacement([p("b", "1.0.0"), p("b", "2.0.0")], {})).toThrow(
      /1\.0\.0 and 2\.0\.0/,
    );
  });

  it("throws when a nested package would itself need nesting", () => {
    expect(() =>
      planPlacement(
        [
          p("a", "1.0.0"),
          p("a", "2.0.0", { b: "1.0.0" }),
          p("b", "1.0.0"),
          p("b", "2.0.0"),
        ],
        { a: "1.0.0", b: "2.0.0" },
      ),
    ).toThrow(/itself nested/);
  });
});

describe("checkResolution", () => {
  const packages = [p("a", "1.0.0", { b: "2.0.0" }), p("b", "2.0.0")];

  it("passes when the recorded version resolves", () => {
    const nm = path.join(dir(), "node_modules");
    pkg(nm, "a", "a", "1.0.0");
    pkg(nm, "b", "b", "2.0.0");
    expect(checkResolution([nm], packages)).toEqual({
      errors: [],
      packagesChecked: 2,
      dependenciesChecked: 1,
    });
  });

  it("reports an unresolved dependency and a version mismatch", () => {
    const missing = path.join(dir(), "node_modules");
    pkg(missing, "a", "a", "1.0.0");
    expect(checkResolution([missing], packages).errors[0]).toMatch(
      /cannot resolve b@2\.0\.0/,
    );

    const wrong = path.join(dir(), "node_modules");
    pkg(wrong, "a", "a", "1.0.0");
    pkg(wrong, "b", "b", "1.0.0");
    expect(checkResolution([wrong], packages).errors[0]).toMatch(
      /resolves to 1\.0\.0, expected 2\.0\.0/,
    );
  });

  it("prefers a nested copy over the top level", () => {
    const nm = path.join(dir(), "node_modules");
    pkg(nm, "a", "a", "1.0.0");
    pkg(nm, "b", "b", "1.0.0");
    pkg(nm, "a/node_modules/b", "b", "2.0.0");
    expect(checkResolution([nm], packages).errors).toEqual([]);
  });
});

describe("readStore", () => {
  it("records linked dependency versions and preferred top-level versions", () => {
    const nm = path.join(dir(), "node_modules");
    const a = pkg(nm, ".pnpm/a@1.0.0/node_modules/a", "a", "1.0.0");
    const b2 = pkg(nm, ".pnpm/b@2.0.0/node_modules/b", "b", "2.0.0");
    symlinkSync(b2, path.join(a, "..", "b"), "junction");
    symlinkSync(a, path.join(nm, "a"), "junction");
    const { packages, preferred } = readStore(nm);
    expect(packages.map((x) => `${x.name}@${x.version}`).sort()).toEqual([
      "a@1.0.0",
      "b@2.0.0",
    ]);
    expect(packages.find((x) => x.name === "a").deps).toEqual({ b: "2.0.0" });
    expect(preferred).toEqual({ a: "1.0.0" });
  });
});

describe("assertNoPersonalData", () => {
  it("rejects .data outside node_modules but ignores db files inside it", () => {
    const root = dir();
    pkg(root, "node_modules/x", "x", "1.0.0");
    writeFileSync(path.join(root, "node_modules", "x", "fixture.db"), "");
    expect(() => assertNoPersonalData(root)).not.toThrow();
    mkdirSync(path.join(root, ".data"));
    expect(() => assertNoPersonalData(root)).toThrow(/\.data/);
  });
});
