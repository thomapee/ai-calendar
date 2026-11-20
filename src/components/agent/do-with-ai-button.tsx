"use client";

import Link from "next/link";
import { buttonClass } from "@/components/use-action";
import { usePlannerBridge } from "./use-bridge";

/**
 * 「交給 AI 代理」: opens the AI 代理 tab, which builds the prompt from the item on the server and
 * puts it in the composer, unsent. Hidden in the web build, where there is no agent.
 */
export function DoWithAiButton({ itemId }: { itemId: string }) {
  const bridge = usePlannerBridge();
  if (!bridge) return null;
  return (
    <Link
      href={`/agent?item=${encodeURIComponent(itemId)}`}
      className={buttonClass}
    >
      交給 AI 代理
    </Link>
  );
}
