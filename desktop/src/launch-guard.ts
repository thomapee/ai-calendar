/**
 * Chromium's remote debugging switches let any local process drive the window, which carries
 * the launch token. The fuses already block the Node inspector in the shipped exe, so an active
 * inspector means the smoke test's fuse-flipped copy: only there are these switches allowed.
 */
const DEBUG_SWITCHES = ["remote-debugging-port", "remote-debugging-pipe"];

export function refusesDebugging(
  hasSwitch: (name: string) => boolean,
  inspectorUrl: string | undefined,
): boolean {
  if (inspectorUrl !== undefined) return false;
  return DEBUG_SWITCHES.some((name) => hasSwitch(name));
}

/** Test hooks need PLANNER_TEST=1 and the Node inspector, so they are dead in what ships. */
export function testHooksEnabled(
  env: NodeJS.ProcessEnv,
  inspectorUrl: string | undefined,
): boolean {
  return env.PLANNER_TEST === "1" && inspectorUrl !== undefined;
}
