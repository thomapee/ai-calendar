import type { Tool } from "./protocol";
import { findFreeSlots } from "./tools/free-slots";
import { listInbox } from "./tools/inbox";
import { getItem } from "./tools/item";
import { getToday } from "./tools/today";
import { getWeek } from "./tools/week";

/** Every tool the planner MCP endpoint serves. */
export const tools: Tool<unknown>[] = [
  getToday,
  getWeek,
  listInbox,
  getItem,
  findFreeSlots,
];
