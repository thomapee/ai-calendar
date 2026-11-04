import { Suspense } from "react";
import { PlannerData } from "@/components/planner/planner-data";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<p>載入中…</p>}>
      <PlannerData searchParams={searchParams} />
    </Suspense>
  );
}
