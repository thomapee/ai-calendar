import {
  activeCourses,
  formatTime,
  htmlToText,
  parseContentDispositionFilename,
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

test("parseContentDispositionFilename decodes RFC 5987 UTF-8 and quoted filenames", () => {
  expect(
    parseContentDispositionFilename(
      "attachment; filename*=UTF-8''%E5%BE%AE%E7%A9%8D%E5%88%86%E8%AC%9B%E7%BE%A9.pdf",
    ),
  ).toBe("微積分講義.pdf");
  expect(
    parseContentDispositionFilename('attachment; filename="hw1.docx"'),
  ).toBe("hw1.docx");
});

test("sanitizeDownloadName removes Windows-illegal characters and path traversal", () => {
  expect(sanitizeDownloadName("../../ch1: intro?.pdf")).toBe("ch1_ intro_.pdf");
  expect(sanitizeDownloadName("CON.txt", "fallback")).toBe("fallback.txt");
});

test("an entity naming no character is kept as written instead of failing", () => {
  expect(htmlToText("<p>a&#99999999;b&#x41;</p>")).toBe("a&#99999999;bA");
});

test("between semesters, when every course is closed, no course is current", () => {
  expect(activeCourses([{ id: 1, is_closed: true }])).toEqual([]);
  expect(
    activeCourses([
      { id: 1, is_closed: true },
      { id: 2, is_closed: false },
    ]),
  ).toEqual([{ id: 2, is_closed: false }]);
  // A TronClass that never says is taken whole.
  expect(activeCourses([{ id: 1 }])).toEqual([{ id: 1 }]);
});
