import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AgentPane } from "@/components/agent/agent-pane";
import { appTimeZone } from "@/lib/time";
import { itemPrompt } from "@/server/agent/item-prompt";
import { getDb } from "@/server/db/client";
import { getAgentNoticeAckAt } from "@/server/planner/settings";

/** 1 to 40 letters or digits (a ULID is 26); anything else names no item. */
const ITEM_ID = /^[0-9A-Za-z]{1,40}$/;

async function AgentData({
  searchParams,
}: {
  searchParams: PageProps<"/agent">["searchParams"];
}) {
  await connection();
  const db = getDb();
  const { item } = await searchParams;
  // 「交給 AI 代理」 links here with ?item=<id>; the prompt is built from the database.
  const prefill =
    typeof item === "string" && ITEM_ID.test(item)
      ? itemPrompt(db, item, appTimeZone())
      : null;
  return (
    <AgentPane
      acknowledged={getAgentNoticeAckAt(db) !== null}
      prefill={prefill}
    />
  );
}

export default function AgentPage({ searchParams }: PageProps<"/agent">) {
  return (
    <main className="flex h-dvh w-full flex-col gap-3 px-4 py-4">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">AI 代理</h1>
        <nav className="flex gap-4 text-sm">
          <Link href="/" className="underline">
            回到日曆
          </Link>
          <Link href="/settings" className="underline">
            設定
          </Link>
        </nav>
      </header>
      <Suspense fallback={<p>載入中…</p>}>
        <AgentData searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
