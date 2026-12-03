import {
  activeCourses,
  forAi,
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

test("forAi keeps the useful fields, as plain text in Taiwan time", () => {
  const out = forAi([
    {
      id: 501,
      title: "作業一",
      end_time: "2026-12-01T15:59:00Z",
      layout: { width: 3 },
      data: { description: "<p>解三題</p>", style: "x" },
      uploads: [{ id: 888, reference_id: 889, name: "題目.pdf", size: 2048 }],
    },
  ]);
  expect(JSON.parse(out)).toEqual({
    id: 501,
    title: "作業一",
    end_time: "2026-12-01 23:59",
    data: { description: "解三題" },
    uploads: [{ id: 888, reference_id: 889, name: "題目.pdf", size: 2048 }],
  });
  // One item per line; a list under a key follows its own line.
  expect(forAi([{ id: 1 }, { id: 2 }])).toBe(
    '{"id":1}' + String.fromCharCode(10) + '{"id":2}',
  );
  expect(
    forAi({ modules: [{ id: 1 }], course: { id: 9 } }).split(
      String.fromCharCode(10),
    ),
  ).toEqual(["modules:", '{"id":1}', "course:", '{"id":9}']);
  expect(forAi([], "沒有作業")).toBe("沒有作業");
  expect(forAi(null)).toBe("（沒有資料）");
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
