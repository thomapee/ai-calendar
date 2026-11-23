import type * as PiModule from "@earendil-works/pi-coding-agent";
import path from "node:path";

export type Pi = typeof PiModule;
export type ModelRuntime = PiModule.ModelRuntime;

/**
 * Turns off what Pi does on its own over the network or in the home folder: install
 * telemetry, the version check, package installs and the model catalog refresh, and keeps
 * its files in `agentDir` instead of `~/.pi` (Pi reads `PI_CODING_AGENT_DIR` when it loads).
 * Model calls are unaffected. Call before `loadPi`.
 */
export function piEnvironment(agentDir: string): void {
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PI_OFFLINE = "1";
  process.env.PI_TELEMETRY = "0";
  process.env.PI_SKIP_VERSION_CHECK = "1";
}

let loaded: Promise<Pi> | null = null;

/** The one place Pi is imported: it is ESM-only and the main bundle is CommonJS. */
export function loadPi(): Promise<Pi> {
  loaded ??= import("@earendil-works/pi-coding-agent");
  return loaded;
}

/** A model runtime that keeps its files in `agentDir` and never refreshes over the network. */
export async function piRuntime(agentDir: string): Promise<ModelRuntime> {
  const { ModelRuntime } = await loadPi();
  return ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"),
    modelsPath: null,
    modelsStorePath: path.join(agentDir, "models-store.json"),
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
}
