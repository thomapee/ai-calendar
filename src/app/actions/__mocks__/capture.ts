// Used by `vi.mock("@/app/actions/capture")` in component tests. An automock
// would load the real module, whose server-only imports (zh.ts) refuse jsdom.
import { vi } from "vitest";
import type * as Real from "../capture";

export const confirmSplitDraftAction =
  vi.fn<typeof Real.confirmSplitDraftAction>();
export const confirmItemDraftAction =
  vi.fn<typeof Real.confirmItemDraftAction>();
export const confirmTimetableDraftAction =
  vi.fn<typeof Real.confirmTimetableDraftAction>();
export const removeDraftCardAction = vi.fn<typeof Real.removeDraftCardAction>();
export const discardDraftAction = vi.fn<typeof Real.discardDraftAction>();
