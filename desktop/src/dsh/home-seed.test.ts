import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WELCOME_NOTICE_VERSION,
  ensureHomeSeed,
  homeSeedPath,
} from "./home-seed";

describe("ensureHomeSeed", () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "home-seed-"));
  });
  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("writes the seed into profiles/web when the file is missing", () => {
    expect(ensureHomeSeed(home, "a: 1\n")).toBe("written");
    expect(fs.readFileSync(homeSeedPath(home), "utf8")).toBe("a: 1\n");
    expect(homeSeedPath(home)).toBe(
      path.join(home, "profiles", "web", "cordis.patch.yml"),
    );
  });

  it("never overwrites a file the student's settings already changed", () => {
    ensureHomeSeed(home, "a: 1\n");
    fs.writeFileSync(homeSeedPath(home), "a: student\n");
    expect(ensureHomeSeed(home, "a: 2\n")).toBe("kept");
    expect(fs.readFileSync(homeSeedPath(home), "utf8")).toBe("a: student\n");
  });

  it("keeps an empty existing file as is", () => {
    fs.mkdirSync(path.dirname(homeSeedPath(home)), { recursive: true });
    fs.writeFileSync(homeSeedPath(home), "");
    expect(ensureHomeSeed(home, "a: 1\n")).toBe("kept");
    expect(fs.readFileSync(homeSeedPath(home), "utf8")).toBe("");
  });
});

describe("WELCOME_NOTICE_VERSION", () => {
  it("matches the version the home seed writes", () => {
    const seed = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "resources",
        "dsh",
        "home-seed.patch.yml",
      ),
      "utf8",
    );
    expect(seed).toContain(`welcomeNoticeVersion: "${WELCOME_NOTICE_VERSION}"`);
  });
});

describe("home-seed.patch.yml", () => {
  it("carries the same welcome-notice version as the constant", () => {
    const seed = fs.readFileSync(
      path.join(__dirname, "../../resources/dsh/home-seed.patch.yml"),
      "utf8",
    );
    expect(seed).toContain(`welcomeNoticeVersion: "${WELCOME_NOTICE_VERSION}"`);
  });
});
