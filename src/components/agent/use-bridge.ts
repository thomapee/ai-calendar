import { useSyncExternalStore } from "react";
import type { PlannerBridge } from "@/lib/desktop-bridge";

const noopSubscribe = () => () => {};
const readBridge = () =>
  (window as unknown as { planner?: PlannerBridge }).planner ?? null;
const readBridgeOnServer = () => undefined;

/** `undefined` on the server and during hydration, then the desktop bridge or null. */
export function usePlannerBridge(): PlannerBridge | null | undefined {
  return useSyncExternalStore(noopSubscribe, readBridge, readBridgeOnServer);
}
