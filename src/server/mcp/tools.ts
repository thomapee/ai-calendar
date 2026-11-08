import type { Tool } from "./protocol";
import { getToday } from "./tools/today";

/** Every tool the planner MCP endpoint serves. */
export const tools: Tool<unknown>[] = [getToday];
