import {
  currentCourses,
  formatTime,
  htmlToText,
  sanitizeDownloadName,
} from "./format";

test("htmlToText strips tags, decodes entities, and preserves line breaks", () => {
  expect(
    htmlToText(
      "<p>第一題 &amp; 第二題</p><ul><li>寫出步驟</li><li>附圖&nbsp;1</li></ul><script>evil()</script>",
    ),
  ).toBe("第一題 & 第二題\n- 寫出步驟\n- 附圖 1");
});

test("formatTime converts ISO UTC timestamps to Taiwan local time (UTC+8)", () => {
  expect(formatTime("2026-11-28T15:59:00Z")).toBe("2026-11-28 23:59");
  expect(formatTime("2026-11-28")).toBe("2026-11-28");
  expect(formatTime(null)).toBe("");
});

test("sanitizeDownloadName removes Windows-illegal characters and path traversal", () => {
  expect(sanitizeDownloadName("../../ch1: intro?.pdf")).toBe("ch1_ intro_.pdf");
  expect(sanitizeDownloadName("CON.txt", "fallback")).toBe("fallback.txt");
});

test("an entity naming no character is kept as written instead of failing", () => {
  expect(htmlToText("<p>a&#99999999;b&#x41;</p>")).toBe("a&#99999999;bA");
});

test("a course is current until its end_date has passed", () => {
  expect(
    currentCourses(
      [
        { id: 1, end_date: "2026-07-31" },
        { id: 2, end_date: "2027-01-31" },
        { id: 3, end_date: "2026-12-05" },
        { id: 4 },
      ],
      "2026-12-05",
    ).map((c) => c.id),
  ).toEqual([2, 3, 4]);
});
