import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { CalendarSources } from "@/components/setup/calendar-sources";
import { CommitmentForm } from "@/components/setup/commitment-form";
import { CourseForm } from "@/components/setup/course-form";
import { TimetableImport } from "@/components/setup/timetable-import";
import { SettingsForm } from "@/components/setup/settings-form";
import { appTimeZone } from "@/lib/time";
import { hasApiKey } from "@/server/ai/deepseek";
import { getDb } from "@/server/db/client";
import { listSources } from "@/server/ics/sources";
import { listCommitments, listCourses } from "@/server/planner/courses";
import { listPendingDrafts } from "@/server/planner/drafts";
import type { SessionCard } from "@/server/ai/capture";
import { getSettings } from "@/server/planner/settings";

async function SettingsData() {
  await connection();
  const db = getDb();
  return (
    <>
      <SettingsForm settings={getSettings(db)} />
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">課程與上課時間</h2>
        <TimetableImport
          drafts={listPendingDrafts(db, "timetable").map((d) => ({
            id: d.id,
            sessions: (d.payload as { sessions: SessionCard[] }).sessions,
          }))}
        />
        <CourseForm courses={listCourses(db)} />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">固定行程（打工、社團）</h2>
        <CommitmentForm commitments={listCommitments(db)} />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">AI 擷取</h2>
        <p>
          {hasApiKey()
            ? "DeepSeek API 金鑰：已設定"
            : "DeepSeek API 金鑰：未設定（開發階段請在 .env.local 設定 DEEPSEEK_API_KEY）"}
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">匯入行事曆</h2>
        <CalendarSources sources={listSources(db)} tz={appTimeZone()} />
      </section>
    </>
  );
}

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">設定</h1>
        <Link href="/" className="text-sm underline">
          回到時程表
        </Link>
      </header>
      <Suspense fallback={<p>載入中…</p>}>
        <SettingsData />
      </Suspense>
    </main>
  );
}
