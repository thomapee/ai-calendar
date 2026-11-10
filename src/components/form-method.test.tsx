import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { Inbox } from "@/components/planner/inbox";
import { ItemForm } from "@/components/planner/item-form";
import { CalendarSources } from "@/components/setup/calendar-sources";
import { CommitmentForm } from "@/components/setup/commitment-form";
import { CourseForm } from "@/components/setup/course-form";
import { SettingsForm } from "@/components/setup/settings-form";
import type { InboxItem } from "@/server/planner/items";

vi.mock("@/app/actions/calendar");
vi.mock("@/app/actions/items");
vi.mock("@/app/actions/setup");
vi.mock("@/app/actions/capture");
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const TZ = "Asia/Taipei";
const item: InboxItem = {
  id: "i1",
  kind: "assignment",
  title: "作業一",
  courseId: null,
  due: null,
  notes: null,
  estimateMinutes: null,
  status: "open",
  origin: "manual",
  createdAt: "2026-11-01T00:00:00.000Z",
  sourceId: null,
  eventKey: null,
  editedFields: "[]",
  sourceRemoved: false,
  courseName: null,
  courseColor: null,
  steps: [],
};

/** Every form rendered by `ui` (after `open`), as [method attribute] pairs. */
async function methods(ui: ReactElement, open?: () => Promise<void>) {
  const { container } = render(ui);
  await open?.();
  const forms = [...container.querySelectorAll("form")];
  expect(forms.length).toBeGreaterThan(0);
  return forms.map((f) => f.getAttribute("method"));
}

// Before hydration a form submits natively; GET would put every field in the URL.
describe("forms submit natively with POST", () => {
  it.each([
    [
      "settings",
      () => (
        <SettingsForm
          settings={{
            semesterStart: null,
            semesterEnd: null,
            studyWindows: {
              "1": null,
              "2": null,
              "3": null,
              "4": null,
              "5": null,
              "6": null,
              "7": null,
            },
          }}
        />
      ),
    ],
    ["commitments", () => <CommitmentForm commitments={[]} />],
    [
      "courses and sessions",
      () => (
        <CourseForm
          courses={[
            {
              id: "c1",
              name: "微積分",
              code: null,
              color: "#3b82f6",
              sessions: [],
            },
          ]}
        />
      ),
    ],
    ["calendar sources", () => <CalendarSources sources={[]} tz={TZ} />],
    ["new item", () => <ItemForm courses={[]} tz={TZ} />],
  ])("%s", async (_, ui) => {
    for (const method of await methods(ui())) expect(method).toBe("post");
  });

  it("inbox steps and item edit", async () => {
    const found = await methods(
      <Inbox items={[item]} courses={[]} tz={TZ} now={Date.now()} />,
      () => userEvent.click(screen.getByRole("button", { name: "編輯" })),
    );
    expect(found).toHaveLength(2);
    for (const method of found) expect(method).toBe("post");
  });
});
