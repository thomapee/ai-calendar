// Checks for stage-gemini.mjs (plain ESM so node runs it directly).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The pinned Gemini CLI (docs/plans/gemini-agent.md); upgrades re-run the ACP contract. */
export const GEMINI_CLI_PACKAGE = "@google/gemini-cli";
export const GEMINI_CLI_VERSION = "0.68.0";

/**
 * null when `dir` holds exactly the pinned Gemini CLI's package.json and bundle/gemini.js and no
 * node_modules (the bundle is self-contained); else why not.
 */
export function checkStagedGemini(dir) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    return `No readable package.json in ${dir}`;
  }
  if (manifest?.name !== GEMINI_CLI_PACKAGE) {
    return `Staged package is ${String(manifest?.name)}, expected ${GEMINI_CLI_PACKAGE}`;
  }
  if (manifest.version !== GEMINI_CLI_VERSION) {
    return `Staged Gemini CLI is ${String(manifest.version)}, expected ${GEMINI_CLI_VERSION}`;
  }
  if (!existsSync(path.join(dir, "bundle", "gemini.js"))) {
    return `The stage is missing bundle/gemini.js`;
  }
  if (existsSync(path.join(dir, "node_modules"))) {
    return `The stage carries node_modules; only package.json and bundle/ ship`;
  }
  return null;
}
