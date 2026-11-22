import path from "node:path";
import { defaultData } from "../store";
import { contextBlock, refreshNow, splitContext, withContext } from "./context";

const now = new Date(2026, 10, 22, 15, 30);

function data() {
  const d = defaultData();
  d.settings.workspaceRoot = "D:\\AI日曆";
  d.courses = [{ id: "c", name: "統計學", color: "#000000", folder: "統計學" }];
  d.assignments = [
    {
      id: "a1",
      courseId: "c",
      title: "期中報告",
      due: "2026-11-28T23:59",
      description: "",
      status: "未完成",
      folder: path.join("作業", "期中報告"),
      steps: [],
    },
  ];
  return d;
}

describe("contextBlock", () => {
  it("says when it is, which 作業 and which 時段", () => {
    expect(
      contextBlock(
        data(),
        "C:\\預設",
        {
          assignmentId: "a1",
          range: { date: "2026-11-25", start: "14:00", end: "16:00" },
        },
        now,
      ),
    ).toBe(
      [
        "<context>",
        "現在：2026-11-22（日）15:30",
        `作業：期中報告（統計學，截止 2026-11-28 23:59，id: a1，資料夾：${path.join("D:\\AI日曆", "統計學", "作業", "期中報告")}）`,
        "時段：2026-11-25（三）14:00–16:00",
        "</context>",
      ].join("\n"),
    );
  });

  it("leaves out a 作業 that no longer exists", () => {
    const block = contextBlock(data(), "C:\\x", { assignmentId: "gone" }, now);
    expect(block).toBe("<context>\n現在：2026-11-22（日）15:30\n</context>");
  });

  it("says when a 作業 has no 截止", () => {
    const d = data();
    d.assignments[0]!.due = null;
    expect(contextBlock(d, "C:\\x", { assignmentId: "a1" }, now)).toContain(
      "期中報告（統計學，沒有截止，id: a1",
    );
  });
});

describe("withContext and splitContext", () => {
  it("round-trips, even with tags in the student's text", () => {
    const block = contextBlock(data(), "C:\\x", {}, now);
    const text = "讀書 <context> </context>";
    expect(splitContext(withContext(block, text))).toEqual({ block, text });
  });

  it("treats a message without a block as plain text", () => {
    expect(splitContext("讀書")).toEqual({ block: null, text: "讀書" });
  });
});

describe("refreshNow", () => {
  it("replaces only the time line", () => {
    const block = contextBlock(data(), "C:\\x", { assignmentId: "a1" }, now);
    const later = refreshNow(block, new Date(2026, 10, 23, 9, 5));
    expect(later).toContain("現在：2026-11-23（一）09:05");
    expect(later).toContain("作業：期中報告");
    expect(later).not.toContain("15:30");
  });
});
