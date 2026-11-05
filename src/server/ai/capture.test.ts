// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AiFailure, ChatContent } from "./deepseek";
import {
  captureSystemPrompt,
  extractCapture,
  type CaptureCall,
  type CaptureContext,
  type CaptureInput,
} from "./capture";

const ctx: CaptureContext = {
  today: "2026-11-05",
  semesterStart: "2026-09-07",
  tz: "Asia/Taipei",
  courses: [
    {
      id: "c-lit",
      name: "西洋文學概論(一)",
      sessions: [
        { id: "s-late", weekday: 1, startTime: "15:10" },
        { id: "s-mon", weekday: 1, startTime: "13:10" },
        { id: "s-wed", weekday: 3, startTime: "09:10" },
      ],
    },
    { id: "c-calc", name: "微積分", sessions: [] },
  ],
};

type Seen = { system: string; user: ChatContent };

function fake(output: unknown, seen: Seen[] = []): CaptureCall {
  return <T>(o: {
    system: string;
    user: ChatContent;
    schema: z.ZodType<T>;
  }) => {
    seen.push({ system: o.system, user: o.user });
    const r = o.schema.safeParse(output);
    return Promise.resolve(
      r.success
        ? { ok: true as const, data: r.data }
        : ({
            ok: false,
            code: "bad_output",
            error: "x",
            retryable: true,
          } satisfies AiFailure),
    );
  };
}

const text = { text: "訊息" };
const image = {
  image: { mediaType: "image/png" as const, base64: "AAAA" },
};

async function items(output: unknown, input: CaptureInput = text, c = ctx) {
  const r = await extractCapture(input, c, fake(output));
  if (!r.ok || r.data.kind !== "item") throw new Error("expected items");
  return r.data.items;
}

describe("extractCapture card mapping", () => {
  it("maps two items to two cards", async () => {
    const cards = await items({
      items: [
        {
          kind: "assignment",
          title: " 期中報告 ",
          course: "微積分",
          due: { date: "2026-11-20", time: "10:00" },
          notes: "3000 字",
        },
        { kind: "exam", title: "小考", course: null, due: null, notes: null },
      ],
    });
    expect(cards).toHaveLength(2);
    expect(cards[0]).toEqual({
      kind: "assignment",
      title: "期中報告",
      courseId: "c-calc",
      courseName: "微積分",
      due: "2026-11-20T02:00:00.000Z",
      needsConfirm: false,
      notes: "3000 字",
      cancelsClass: false,
      skipSessionId: null,
    });
    expect(cards[1]).toMatchObject({
      kind: "exam",
      courseId: null,
      courseName: null,
      due: null,
      notes: null,
    });
  });

  it("returns empty for no items", async () => {
    const r = await extractCapture(text, ctx, fake({ items: [] }));
    expect(r).toEqual({ ok: true, data: { kind: "empty" } });
  });

  it("returns a timetable for sessions", async () => {
    const r = await extractCapture(
      image,
      ctx,
      fake({
        sessions: [
          {
            weekday: 2,
            start: "09:10",
            end: "12:00",
            course: "微積分",
            room: "A101",
          },
        ],
      }),
    );
    expect(r).toEqual({
      ok: true,
      data: {
        kind: "timetable",
        sessions: [
          {
            weekday: 2,
            start: "09:10",
            end: "12:00",
            courseName: "微積分",
            location: "A101",
          },
        ],
      },
    });
  });

  it("matches course names through normalizeName", async () => {
    const [card] = await items({
      items: [
        {
          kind: "other",
          title: "t",
          course: "西洋文學概論（一）",
          due: null,
          notes: null,
        },
      ],
    });
    expect(card).toMatchObject({
      courseId: "c-lit",
      courseName: "西洋文學概論(一)",
    });
  });

  it("keeps the name of an unknown course with a null id", async () => {
    const [card] = await items({
      items: [
        {
          kind: "other",
          title: "t",
          course: "不存在的課",
          due: null,
          notes: null,
        },
      ],
    });
    expect(card).toMatchObject({ courseId: null, courseName: "不存在的課" });
  });

  it("cuts long titles to 120 and notes to 2000", async () => {
    const [card] = await items({
      items: [
        {
          kind: "other",
          title: "題".repeat(130),
          course: null,
          due: null,
          notes: "註".repeat(2100),
        },
      ],
    });
    expect(card?.title).toHaveLength(120);
    expect(card?.notes).toHaveLength(2000);
  });

  it("falls back to other for an unknown kind and strips unknown keys", async () => {
    const [card] = await items({
      items: [{ kind: "party", title: "t", extra: 1, dateUncertain: true }],
    });
    expect(card).toMatchObject({ kind: "other", needsConfirm: false });
    expect(card).not.toHaveProperty("extra");
  });

  it("rejects output with neither items nor sessions", async () => {
    const r = await extractCapture(text, ctx, fake({}));
    expect(r).toMatchObject({ ok: false, code: "bad_output" });
  });
});

describe("extractCapture cancelled class", () => {
  const cancel = (course: string | null, date: string) => ({
    items: [
      {
        kind: "other",
        title: "停課",
        course,
        due: { date, time: "08:00" },
        notes: null,
        cancelsClass: true,
      },
    ],
  });

  it("uses the earliest class start and its session id", async () => {
    const [card] = await items(cancel("西洋文學概論(一)", "2026-10-26"));
    expect(card).toMatchObject({
      due: "2026-10-26T05:10:00.000Z",
      skipSessionId: "s-mon",
      cancelsClass: true,
    });
  });

  it("falls back to 23:59 without a session that day", async () => {
    const [card] = await items(cancel("西洋文學概論(一)", "2026-10-27"));
    expect(card).toMatchObject({
      due: "2026-10-27T15:59:00.000Z",
      skipSessionId: null,
      cancelsClass: true,
    });
  });

  it("falls back to 23:59 without a matched course", async () => {
    const [card] = await items(cancel("不存在的課", "2026-10-26"));
    expect(card).toMatchObject({
      due: "2026-10-26T15:59:00.000Z",
      skipSessionId: null,
    });
  });
});

describe("extractCapture date confirmation", () => {
  const out = {
    items: [{ kind: "other", title: "t", due: { dayOffset: 1 } }],
  };

  it("asks for confirmation on relative dates from an image", async () => {
    const [card] = await items(out, image);
    expect(card?.needsConfirm).toBe(true);
  });

  it("does not for text", async () => {
    const [card] = await items(out);
    expect(card?.needsConfirm).toBe(false);
  });

  it("does not for absolute dates from an image", async () => {
    const [card] = await items(
      { items: [{ kind: "other", title: "t", due: { date: "2026-11-09" } }] },
      image,
    );
    expect(card?.needsConfirm).toBe(false);
  });

  const flagged = (flag?: boolean) => ({
    items: [
      {
        kind: "other",
        title: "t",
        due: { date: "2026-11-09" },
        ...(flag === undefined ? {} : { dateUncertain: flag }),
      },
    ],
  });

  it("honours the model dateUncertain flag on an image", async () => {
    const [card] = await items(flagged(true), image);
    expect(card?.needsConfirm).toBe(true);
  });

  it("ignores the dateUncertain flag for text", async () => {
    const [card] = await items(flagged(true));
    expect(card?.needsConfirm).toBe(false);
  });

  it("does not flag an absolute image date without the flag", async () => {
    const [card] = await items(flagged(), image);
    expect(card?.needsConfirm).toBe(false);
  });
});

describe("extractCapture sessions", () => {
  it("drops weekday 8 and non-increasing times", async () => {
    const mk = (weekday: number, start: string, end: string) => ({
      weekday,
      start,
      end,
      course: "微積分",
      room: null,
    });
    const r = await extractCapture(
      image,
      ctx,
      fake({
        sessions: [
          mk(8, "09:00", "10:00"),
          mk(0, "09:00", "10:00"),
          mk(1, "10:00", "09:00"),
          mk(1, "10:00", "10:00"),
          mk(2, "09:00", "10:00"),
        ],
      }),
    );
    expect(r).toMatchObject({
      ok: true,
      data: {
        kind: "timetable",
        sessions: [{ weekday: 2, location: null }],
      },
    });
    if (r.ok && r.data.kind === "timetable")
      expect(r.data.sessions).toHaveLength(1);
  });
});

describe("extractCapture request", () => {
  it("sends text as the user content", async () => {
    const seen: Seen[] = [];
    await extractCapture(text, ctx, fake({ items: [] }, seen));
    expect(seen[0]?.user).toBe("訊息");
    expect(seen[0]?.system).toBe(captureSystemPrompt(ctx));
  });

  it("sends an image as text plus image_url", async () => {
    const seen: Seen[] = [];
    await extractCapture(image, ctx, fake({ items: [] }, seen));
    expect(seen[0]?.user).toEqual([
      { type: "text", text: "請擷取這張圖片。" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ]);
  });

  it("passes a call failure through", async () => {
    const failure: AiFailure = {
      ok: false,
      code: "no_key",
      error: "e",
      retryable: false,
    };
    const r = await extractCapture(text, ctx, () => Promise.resolve(failure));
    expect(r).toBe(failure);
  });
});

const PROMPT = `你是台灣大學生的學習排程助理。使用者貼上一則訊息（LINE 群組、老師信件、課程公告、學校通知）或一張截圖，請擷取其中「需要行動的事項」。
今天是 2026-11-05（星期四，台北時間 UTC+8）。學期第 1 週的星期一是 2026-09-07。使用者的課程清單：["西洋文學概論(一)","微積分"]。
只輸出一個 JSON 物件，不要其他文字。所有文字欄位一律使用繁體中文（台灣用語）；課程名稱、專有名詞、英文原文可保留原樣。
一般事項輸出：{"items":[{"kind":"assignment|exam|other","title":"簡短標題","course":"課程清單中的完全相同字串，不屬於任何課程則為 null","due":{...} 或 null,"notes":"標題與期限以外的有用細節（字數、範圍、地點、繳交方式、扣分規則），沒有則為 null"}]}
- kind：作業/報告/心得=assignment；考試與小考=exam；停課、社團、打工、宿舍、學校行政事項=other。
- 一則訊息可含多件事項；若沒有任何需要行動的事項（例如閒聊、訂便當），輸出 {"items":[]}。
- 訊息若更正了先前的日期，只採用新的日期。停課的 due 是被取消那堂課的開始時間；活動的 due 是活動開始時間；考試的 due 是考試開始時間。
- due 不要自己換算相對日期，照原文填其中一種寫法（weekday 用 1=星期一…7=星期日）：
  {"date":"YYYY-MM-DD"}（月/日未寫年份時取今天起最近的那一天；民國年加 1911）
  {"weekOffset":0,"weekday":5}（「這週五」weekOffset=0，「下週五」weekOffset=1）
  {"week":9,"weekday":5}（「第 9 週星期五」；只寫「第 N 週」或「第 N 週前」則 weekday 填 7）
  {"dayOffset":1}（今天=0、明天=1、後天=2）
  以上任一種都可加 "time":"HH:mm"（24 小時制，只在原文明講時間時才填；「before class」「週末前」等沒有明確時刻就不要填 time）。
- 不要編造原文沒有的資訊。
- 截圖中若有日期分隔列（例如 10/19（週一）），訊息裡的相對日期（明天、下週）以該訊息所在日期為準，不是今天。
- 若事項是某堂課停課、補假或不上課，加上 "cancelsClass":true，due 只填日期（例如 {"date":"2026-10-26"}），不要填 time。
- 若訊息裡的相對日期（明天、後天、下週…）所在的訊息，其上方的日期分隔列在截圖中看不到，加上 "dateUncertain":true，仍然給出你最佳推測的 due。日期分隔列看得到時不要加。
- 老師的提醒、示範、舉例、說明不是事項，除非它明確要求在某個時間前做某件事。
- 訊息沒有寫出課程名稱，而且課程清單中不只一門課可能符合時，course 填 null。
若圖片是週課表，改輸出 {"sessions":[{"weekday":1,"start":"HH:mm","end":"HH:mm","course":"課程清單中的名稱","room":"教室，照圖上寫法"}]}；連續的節次合併成一堂課。`;

describe("captureSystemPrompt", () => {
  it("matches the v3 prompt exactly for a fixed context", () => {
    expect(captureSystemPrompt(ctx)).toBe(PROMPT);
  });

  it("computes the weekday from today", () => {
    expect(captureSystemPrompt(ctx)).toContain("星期四");
    expect(captureSystemPrompt({ ...ctx, today: "2026-11-06" })).toContain(
      "今天是 2026-11-06（星期五，",
    );
  });

  it("notes an unset semester start", () => {
    const p = captureSystemPrompt({ ...ctx, semesterStart: null });
    expect(p).toContain("學期開始日未設定。");
    expect(p).not.toContain("學期第 1 週的星期一是");
  });

  it("notes an empty course list", () => {
    const p = captureSystemPrompt({ ...ctx, courses: [] });
    expect(p).toContain("使用者的課程清單：[]（尚未建立）。");
  });
});
