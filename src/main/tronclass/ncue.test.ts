import { readFileSync } from "node:fs";
import path from "node:path";
import { lookupMeetings, ncueTerm, parseTimePlace, type Fetch } from "./ncue";

test("parseTimePlace reads weekday, periods and room, several groups, a single period, and skips junk", () => {
  expect(parseTimePlace("(一) 05-06 13102 ")).toEqual([
    { weekday: 1, start: "13:10", end: "14:55", room: "13102" },
  ]);
  expect(parseTimePlace("(二) 03-04 T202 (四) 07")).toEqual([
    { weekday: 2, start: "10:15", end: "12:00", room: "T202" },
    { weekday: 4, start: "15:15", end: "16:05", room: "" },
  ]);
  expect(parseTimePlace("(五) 07 (日) 10-13 線上")).toEqual([
    { weekday: 5, start: "15:15", end: "16:05", room: "" },
    { weekday: 0, start: "18:20", end: "21:55", room: "線上" },
  ]);
  expect(parseTimePlace("")).toEqual([]);
  expect(parseTimePlace("另訂 (三) 99 X (一) 06-05")).toEqual([]);
});

test("parseTimePlace reads the school's other shapes: runs joined by 、, the unknown period 14, rooms with spaces", () => {
  expect(parseTimePlace("(五) 02-04 15104 水墨教室")).toEqual([
    { weekday: 5, start: "09:05", end: "12:00", room: "15104 水墨教室" },
  ]);
  expect(parseTimePlace("(三) 01、05、14 教學媒體研究室")).toEqual([
    { weekday: 3, start: "08:10", end: "09:00", room: "教學媒體研究室" },
    { weekday: 3, start: "13:10", end: "14:00", room: "教學媒體研究室" },
  ]);
  expect(parseTimePlace("(四) 06-08  音樂教室(二樓)")).toEqual([
    { weekday: 4, start: "14:05", end: "17:00", room: "音樂教室(二樓)" },
  ]);
});

test("ncueTerm maps an NCUE course_code to its semester", () => {
  expect(ncueTerm("115_1_41005")).toMatchObject({
    year: "115",
    semester: "1",
    code: "41005",
    start: "2026-09-14",
    end: "2027-01-17",
  });
  // 下學期 starts on the Monday of the week of 2/22.
  expect(ncueTerm("117_2_41005")).toMatchObject({
    start: "2029-02-19",
    end: "2029-06-24",
  });
  expect(ncueTerm(null)).toBeNull();
});

test("lookupMeetings gets a token and cookie, then posts the query and reads the course's row", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fake: Fetch = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(
      calls.length === 1
        ? new Response(
            '<form><input name="__RequestVerificationToken" type="hidden" value="tok123" /></form>',
            {
              headers: [
                ["set-cookie", "a=1; path=/; HttpOnly"],
                ["set-cookie", "b=2; path=/"],
              ],
            },
          )
        : new Response(
            `<table><tr><td data-th="課程代碼">41006</td><td data-th="時間地點">(二) 01-02 X</td></tr>
             <tr><td data-th="課程代碼">41005</td><td data-th="時間地點">(一) 05-06 13102 </td></tr></table>`,
          ),
    );
  };
  const term = ncueTerm("115_1_41005")!;

  expect(await lookupMeetings(term, fake)).toEqual([
    { weekday: 1, start: "13:10", end: "14:55", room: "13102" },
  ]);
  const [get, post] = calls;
  const url = "https://webap0.ncue.edu.tw/DEANV2/Other/OB010";
  expect(get).toMatchObject({ url });
  expect(get!.init?.method).toBeUndefined();
  expect(post).toMatchObject({
    url,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: "a=1; b=2",
      },
    },
  });
  expect(
    Object.fromEntries(new URLSearchParams(post!.init!.body as string)),
  ).toEqual({
    __RequestVerificationToken: "tok123",
    sel_cls_branch: "D",
    sel_yms_year: "115",
    sel_yms_smester: "1",
    scr_selcode: "41005",
    sel_cls_id: "",
    sel_sct_week: "",
    sub_name: "",
    emp_name: "",
    sel_scr_english: "",
    sel_SCR_IS_DIS_LEARN: "",
    CatchBot: "",
  });

  // The school's real answer for one course (teacher names left out).
  const real = readFileSync(
    path.join(import.meta.dirname, "ob010-55011.fixture.html"),
    "utf8",
  );
  const answer: Fetch = (_url, init) =>
    Promise.resolve(
      new Response(
        init?.method
          ? real
          : '<input name="__RequestVerificationToken" value="t">',
      ),
    );
  expect(await lookupMeetings(ncueTerm("115_1_55011")!, answer)).toEqual([
    { weekday: 1, start: "08:10", end: "09:55", room: "33201" },
    { weekday: 4, start: "08:10", end: "09:55", room: "33201" },
    { weekday: 4, start: "13:10", end: "18:00", room: "33201" },
  ]);

  const down: Fetch = () =>
    Promise.resolve(new Response("busy", { status: 503 }));
  await expect(lookupMeetings(term, down)).rejects.toThrow("HTTP 503");
});
