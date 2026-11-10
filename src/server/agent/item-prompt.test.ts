// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openDb } from "../db/client";
import { createCourse } from "../planner/courses";
import { addStep, createItem, setStepStatus } from "../planner/items";
import { buildItemPrompt, courseFolderName, itemPrompt } from "./item-prompt";

const TZ = "Asia/Taipei";

describe("courseFolderName", () => {
  it("keeps an ordinary course name", () => {
    expect(courseFolderName("資料結構")).toBe("資料結構");
    expect(courseFolderName("  微積分 (二)  ")).toBe("微積分 (二)");
  });

  it("removes characters Windows refuses in a folder name", () => {
    expect(courseFolderName('C/C++: 程式<設計>?"*|\\')).toBe("CC++ 程式設計");
    expect(courseFolderName("報告\u0007\u202e名")).toBe("報告名");
    expect(courseFolderName("統計學...  ")).toBe("統計學");
  });

  it("avoids reserved device names and caps the length", () => {
    expect(courseFolderName("CON")).toBe("CON_");
    expect(courseFolderName("lpt1.txt")).toBe("lpt1.txt_");
    expect(courseFolderName("課".repeat(100))).toBe("課".repeat(60));
  });

  it("returns null when nothing usable is left", () => {
    expect(courseFolderName("..")).toBeNull();
    expect(courseFolderName(' <>:"/\\|?* ')).toBeNull();
  });
});

describe("buildItemPrompt", () => {
  const item = {
    kind: "assignment" as const,
    title: "期末報告",
    courseName: "資料結構",
    due: "2026-11-20T15:59:00.000Z",
    notes: "需要 10 頁，附參考資料",
    steps: [
      { title: "找資料", minutes: 30, status: "done" as const },
      { title: "寫大綱", minutes: 20, status: "todo" as const },
      { title: "不要的", minutes: 10, status: "dropped" as const },
    ],
  };

  it("lists the title, course, due, folder, steps and notes", () => {
    expect(buildItemPrompt(item, TZ)).toBe(
      [
        "請幫我處理這項作業：期末報告",
        "課程：資料結構",
        "截止：11/20（五）23:59",
        "請把檔案放在工作區裡的「資料結構」資料夾（例如 資料結構/大綱.md）。",
        "步驟：",
        "- 找資料（30 分鐘，已完成）",
        "- 寫大綱（20 分鐘）",
        "備註：",
        "需要 10 頁，附參考資料",
      ].join("\n"),
    );
  });

  it("leaves out what the item does not have", () => {
    expect(
      buildItemPrompt(
        {
          kind: "exam",
          title: "期中考",
          courseName: null,
          due: null,
          notes: null,
          steps: [],
        },
        TZ,
      ),
    ).toBe(["請幫我處理這項考試：期中考", "請把檔案放在工作區裡。"].join("\n"));
  });

  it("stays within the 8,000 characters the agent tab accepts", () => {
    const prompt = buildItemPrompt({ ...item, notes: "長".repeat(9000) }, TZ);
    expect(prompt.length).toBe(8000);
    expect(prompt).toContain("「資料結構」資料夾");
    expect(prompt.endsWith("…")).toBe(true);
  });

  it("keeps the folder line when the steps alone run past the limit", () => {
    const steps = Array.from({ length: 400 }, (_, i) => ({
      title: `步驟${i}`.padEnd(30, "長"),
      minutes: 30,
      status: "todo" as const,
    }));
    const prompt = buildItemPrompt({ ...item, steps }, TZ);
    expect(prompt.length).toBeLessThanOrEqual(8000);
    expect(prompt).toContain("「資料結構」資料夾");
  });

  it.each([0, 1])(
    "never ends on half of a surrogate pair (offset %i)",
    (offset) => {
      const notes = "a".repeat(offset) + "\u{1d11e}".repeat(5000);
      const prompt = buildItemPrompt({ ...item, notes }, TZ);
      expect(prompt.length).toBeLessThanOrEqual(8000);
      expect(prompt.endsWith("…")).toBe(true);
      expect(prompt).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/u);
      expect(prompt.isWellFormed()).toBe(true);
    },
  );
});

describe("itemPrompt", () => {
  it("reads the item, its course and steps", () => {
    const db = openDb(":memory:");
    const courseId = createCourse(db, { name: "資料結構", color: "#3b82f6" });
    const id = createItem(db, {
      kind: "assignment",
      title: "期末報告",
      courseId,
      notes: "十頁",
    });
    const done = addStep(db, { itemId: id, title: "找資料", minutes: 30 });
    setStepStatus(db, done, "done");
    addStep(db, { itemId: id, title: "寫大綱", minutes: 20 });
    const prompt = itemPrompt(db, id, TZ);
    expect(prompt).toContain("請幫我處理這項作業：期末報告");
    expect(prompt).toContain("課程：資料結構");
    expect(prompt).toContain(
      "- 找資料（30 分鐘，已完成）\n- 寫大綱（20 分鐘）",
    );
    expect(prompt).toContain("備註：\n十頁");
  });

  it("returns null for an unknown item", () => {
    expect(itemPrompt(openDb(":memory:"), "nope", TZ)).toBeNull();
  });
});
