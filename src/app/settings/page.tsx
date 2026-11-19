import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { ApiKeyForm } from "@/components/settings/api-key-form";
import { CalendarSources } from "@/components/setup/calendar-sources";
import { CommitmentForm } from "@/components/setup/commitment-form";
import { CourseForm } from "@/components/setup/course-form";
import { TimetableImport } from "@/components/setup/timetable-import";
import { SettingsForm } from "@/components/setup/settings-form";
import { appTimeZone } from "@/lib/time";
import { getDb } from "@/server/db/client";
import { listSources } from "@/server/ics/sources";
import { listCommitments, listCourses } from "@/server/planner/courses";
import { listPendingDrafts } from "@/server/planner/drafts";
import type { SessionCard } from "@/server/ai/capture";
import { getSettings } from "@/server/planner/settings";
// Bundled at build time, so the version needs no IPC from the desktop shell.
import packageJson from "../../../package.json";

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
        <h2 className="text-lg font-semibold">API 金鑰</h2>
        <ApiKeyForm />
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">外部行事曆</h2>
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
          回到日曆
        </Link>
      </header>
      <Suspense fallback={<p>載入中…</p>}>
        <SettingsData />
      </Suspense>
      <p className="text-sm text-zinc-500">版本 {packageJson.version}</p>
    </main>
  );
}
