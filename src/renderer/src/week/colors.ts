import type { Data } from "../../../shared/types";

export const UNCATEGORIZED = "#8d999b";

/** A 行程 of a course takes the course color; any other its 類別 color, or grey. */
export function occurrenceColor(
  data: Pick<Data, "categories" | "courses">,
  occ: { categoryId: string | null; courseId: string | null },
): string {
  if (occ.courseId !== null) {
    const course = data.courses.find((c) => c.id === occ.courseId);
    if (course) return course.color;
  }
  return (
    data.categories.find((c) => c.id === occ.categoryId)?.color ?? UNCATEGORIZED
  );
}
