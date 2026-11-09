import type { Tool } from "./protocol";
import { findFreeSlots } from "./tools/free-slots";
import { completeStep } from "./tools/complete-step";
import { listInbox } from "./tools/inbox";
import { getItem } from "./tools/item";
import { createItemDraft } from "./tools/item-draft";
import { proposeChanges } from "./tools/propose";
import { splitItemDraft } from "./tools/split-draft";
import { getToday } from "./tools/today";
import { getWeek } from "./tools/week";

/** Every tool the planner MCP endpoint serves. */
export const tools: Tool<unknown>[] = [
  getToday,
  getWeek,
  listInbox,
  getItem,
  findFreeSlots,
  createItemDraft,
  splitItemDraft,
  completeStep,
  proposeChanges,
];
