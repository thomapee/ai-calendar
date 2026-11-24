import path from "node:path";

export type TronClassUpload = {
  id: number;
  referenceId: number | null;
  name: string;
  size: number | null;
  /** A video or audio file (by its type, MIME type or extension). */
  media: boolean;
};

/** The largest TronClass file downloaded. */
export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

export type Dict = Record<string, unknown>;

export const asDict = (v: unknown): Dict | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : null;

export const asList = (v: unknown): Dict[] =>
  Array.isArray(v) ? v.map(asDict).filter((x): x is Dict => x !== null) : [];

export const str = (v: unknown): string =>
  typeof v === "string" ? v.trim() : "";

export const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

const scalar = (v: unknown): string => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string") return v.trim();
  return "";
};

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

/** Turns HTML from TronClass descriptions/bulletins into compact plain text. */
export function htmlToText(html: string): string {
  if (!html) return "";
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    )
    .replace(/&(nbsp|amp|lt|gt|quot|#39|apos);/gi, (m) => {
      return ENTITIES[m.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Formats a TronClass timestamp (ISO UTC or local string) into Taiwan wall-clock time
 * (`YYYY-MM-DD HH:mm`), matching AI日曆's Asia/Taipei convention.
 */
export function formatTime(raw: unknown): string {
  const s = str(raw);
  if (!s) return "";
  // Date-only values stay as dates.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return s;
  const local = new Date(ms + TAIPEI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/** Formats a byte count into a short readable size. */
export function formatSize(bytes: number | null): string {
  if (bytes === null || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const MEDIA_EXT =
  /\.(mp4|m4v|mov|avi|wmv|mkv|webm|flv|mpe?g|3gp|mp3|m4a|wav|aac|flac|ogg|oga|wma|opus)$/i;

function isMedia(u: Dict, name: string): boolean {
  const kind = `${str(u.type)} ${str(u.mime_type)} ${str(u.content_type)}`;
  return /\b(video|audio)\b/i.test(kind) || MEDIA_EXT.test(name);
}

/** Extracts downloadable upload entries from a TronClass activity, homework, or bulletin object. */
export function extractUploads(raw: unknown): TronClassUpload[] {
  const seen = new Set<number>();
  const out: TronClassUpload[] = [];
  for (const u of asList(raw)) {
    const id = num(u.id) ?? num(u.upload_id);
    const refId = num(u.reference_id);
    const key = id ?? refId;
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    const name = str(u.name) || str(u.file_name) || `檔案-${key}`;
    const size = num(u.size);
    out.push({
      id: id ?? key,
      referenceId: refId,
      name,
      size,
      media: isMedia(u, name),
    });
  }
  return out;
}

/** Parses `filename*=UTF-8''...` or `filename="..."` from a Content-Disposition header. */
export function parseContentDispositionFilename(
  header: string | null,
): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (star?.[1]) {
    try {
      const decoded = decodeURIComponent(
        star[1].trim().replace(/^["']|["']$/g, ""),
      );
      if (decoded) return decoded;
    } catch {
      // Fall through to plain filename.
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(
    header,
  );
  const raw = (plain?.[1] ?? plain?.[2] ?? "").trim();
  return raw || null;
}

const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Makes a filename safe on Windows while preserving its extension. */
export function sanitizeDownloadName(
  raw: string,
  fallback = "download",
): string {
  const base = path.basename(raw.replace(/[/\\]+/g, "/")).trim();
  const parsed = path.parse(base);
  const cleanPart = (s: string) =>
    s
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")
      .replace(/[. ]+$/g, "")
      .trim();
  let stem = cleanPart(parsed.name);
  const ext = cleanPart(parsed.ext);
  if (!stem || RESERVED_WIN.test(stem)) stem = fallback;
  const maxStem = Math.max(1, 140 - ext.length);
  return `${stem.slice(0, maxStem)}${ext}`;
}

function uploadLine(u: TronClassUpload): string {
  const parts = [`uploadId: ${u.id}`];
  if (u.referenceId !== null && u.referenceId !== u.id)
    parts.push(`referenceId: ${u.referenceId}`);
  const size = formatSize(u.size);
  if (size) parts.push(size);
  return `  - 檔案：${u.name}（${parts.join("，")}）`;
}

function clip(text: string, max = 300): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

/** The open (current-semester) courses; all of them when none says whether it is closed. */
export function activeCourses(rawCourses: unknown[]): Dict[] {
  const courses = asList(rawCourses);
  const active = courses.filter((c) => c.is_closed !== true);
  return active.length > 0 ? active : courses;
}

export function formatCourses(
  rawCourses: unknown[],
  { allSemesters }: { allSemesters?: boolean } = {},
): string {
  const courses = asList(rawCourses);
  if (courses.length === 0) return "TronClass 目前沒有課程。";

  // Unless allSemesters is requested, prefer active/current courses when semester metadata exists.
  let shown = courses;
  let filteredNote = "";
  if (!allSemesters) {
    const active = activeCourses(courses);
    if (active.length < courses.length) {
      shown = active;
      filteredNote = `（僅顯示進行中課程，共 ${courses.length} 門；加 allSemesters: true 可看歷年課程）`;
    }
  }

  const lines = [`TronClass 課程（${shown.length} 門）${filteredNote}：`];
  for (const c of shown) {
    const id = num(c.id);
    const name = str(c.name) || str(c.display_name) || "未命名課程";
    const sem = asDict(c.semester);
    const year = asDict(c.academic_year);
    const term = [str(year?.name), str(sem?.name)].filter(Boolean).join(" ");
    const teachers = asList(c.instructors)
      .map((i) => str(i.name))
      .filter(Boolean)
      .join("、");
    const code = str(c.course_code);
    const meta = [
      id !== null ? `courseId: ${id}` : "",
      term,
      teachers ? `教師：${teachers}` : "",
      code ? `課號：${code}` : "",
      c.is_closed === true ? "已結束" : "",
    ].filter(Boolean);
    lines.push(`- ${name}（${meta.join("，")}）`);
  }
  return lines.join("\n");
}

const TODO_TYPES: Record<string, string> = {
  homework: "作業",
  exam: "測驗",
  questionnaire: "問卷",
  classroom_exam: "隨堂測驗",
  discussion: "討論",
  material: "教材",
};

export function formatTodos(rawTodos: unknown[]): string {
  const todos = asList(rawTodos);
  if (todos.length === 0) return "TronClass 目前沒有待辦事項。";
  const lines = [`TronClass 待辦事項（${todos.length} 項）：`];
  for (const t of todos) {
    const title = str(t.title) || "未命名項目";
    const kind = TODO_TYPES[str(t.type)] ?? (str(t.type) || "活動");
    const courseName = str(t.course_name);
    const courseId = num(t.course_id);
    const activityId = num(t.id) ?? num(t.activity_id);
    const due = formatTime(t.end_time);
    const meta = [
      courseName,
      courseId !== null ? `courseId: ${courseId}` : "",
      activityId !== null ? `activityId: ${activityId}` : "",
      due ? `截止：${due}` : "無截止時間",
    ].filter(Boolean);
    lines.push(`- [${kind}] ${title}（${meta.join("，")}）`);
  }
  return lines.join("\n");
}

export function formatCourseSummary(
  rawCourse: unknown,
  rawModules: unknown[],
): string {
  const c = asDict(rawCourse);
  if (!c) return "找不到課程資料。";
  const name = str(c.name) || str(c.display_name) || "未命名課程";
  const id = num(c.id);
  const teachers = asList(c.instructors)
    .map((i) => str(i.name))
    .filter(Boolean)
    .join("、");
  const sem = asDict(c.semester);
  const year = asDict(c.academic_year);
  const term = [str(year?.name), str(sem?.name)].filter(Boolean).join(" ");
  const lines = [
    `課程：${name}（${[id !== null ? `courseId: ${id}` : "", term, teachers ? `教師：${teachers}` : "", str(c.course_code) ? `課號：${str(c.course_code)}` : ""].filter(Boolean).join("，")}）`,
  ];
  const start = formatTime(c.start_date);
  const end = formatTime(c.end_date);
  if (start || end) lines.push(`期間：${start || "?"} ～ ${end || "?"}`);

  const outline = htmlToText(
    str(c.course_outline) || str(c.syllabus) || str(c.description),
  );
  if (outline) lines.push(`大綱：${clip(outline, 1200)}`);

  const modules = asList(rawModules);
  if (modules.length > 0) {
    lines.push(`章節（${modules.length} 個）：`);
    for (const m of modules) {
      const mName = str(m.name) || "未命名章節";
      const mId = num(m.id);
      lines.push(`- ${mName}${mId !== null ? `（moduleId: ${mId}）` : ""}`);
    }
  }
  return lines.join("\n");
}

/** Whether a homework (or its score entry) says it was handed in. */
export function isSubmitted(hw: Dict): boolean {
  const status = str(hw.submit_status) || str(hw.status);
  return hw.submitted === true || status === "submitted" || status === "graded";
}

function submitStatusText(hw: Dict): string {
  const status = str(hw.submit_status) || str(hw.status);
  if (isSubmitted(hw)) return "已繳交";
  if (status === "unsubmitted" || hw.submitted === false) return "未繳交";
  return status;
}

export function formatHomeworks(
  rawHomeworks: unknown[],
  rawScores: unknown[] = [],
): string {
  const list = asList(rawHomeworks);
  if (list.length === 0) return "這門課目前沒有作業。";

  const scoreById = new Map<number, Dict>();
  for (const s of asList(rawScores)) {
    const id = num(s.activity_id) ?? num(s.homework_id) ?? num(s.id);
    if (id !== null) scoreById.set(id, s);
  }

  const lines = [`作業（${list.length} 份）：`];
  for (const hw of list) {
    const id = num(hw.id);
    const title = str(hw.title) || "未命名作業";
    const due = formatTime(hw.end_time);
    const start = formatTime(hw.start_time);
    const sc = id !== null ? scoreById.get(id) : undefined;
    const status = submitStatusText(hw) || (sc ? submitStatusText(sc) : "");
    const score = scalar(hw.score) || scalar(sc?.score);
    const meta = [
      id !== null ? `activityId: ${id}` : "",
      due ? `截止：${due}` : "無截止時間",
      start ? `開放：${start}` : "",
      status,
      score ? `分數：${score}` : "",
    ].filter(Boolean);
    lines.push(`- ${title}（${meta.join("，")}）`);

    const data = asDict(hw.data);
    const desc = htmlToText(str(data?.description) || str(hw.description));
    if (desc) lines.push(`  說明：${clip(desc, 300)}`);

    const uploads = [
      ...extractUploads(hw.uploads),
      ...extractUploads(data?.uploads),
    ];
    for (const u of uploads) lines.push(uploadLine(u));
  }
  return lines.join("\n");
}

const ACTIVITY_TYPES: Record<string, string> = {
  material: "教材",
  homework: "作業",
  exam: "測驗",
  online_video: "影片",
  video: "影片",
  web_link: "連結",
  page: "頁面",
  forum: "討論",
  discussion: "討論",
  questionnaire: "問卷",
  classroom: "課堂互動",
  lesson: "課程錄影",
};

export function formatMaterials(
  rawModules: unknown[],
  rawActivities: unknown[],
  rawExtraMaterials: unknown[] = [],
): string {
  const modules = asList(rawModules);
  const activities = asList(rawActivities);
  const extra = asList(rawExtraMaterials);

  if (activities.length === 0 && extra.length === 0)
    return "這門課目前沒有教材或活動。";

  const moduleName = new Map<number, string>();
  for (const m of modules) {
    const id = num(m.id);
    if (id !== null) moduleName.set(id, str(m.name) || `章節 ${id}`);
  }

  const groups = new Map<string, Dict[]>();
  for (const a of activities) {
    const mId = num(a.module_id);
    const label =
      (mId !== null ? moduleName.get(mId) : undefined) ?? "未分類章節";
    const list = groups.get(label) ?? [];
    list.push(a);
    groups.set(label, list);
  }

  const lines: string[] = [];
  for (const [group, items] of groups) {
    lines.push(`【${group}】`);
    for (const a of items) {
      const id = num(a.id);
      const kind = ACTIVITY_TYPES[str(a.type)] ?? (str(a.type) || "項目");
      const title = str(a.title) || "未命名項目";
      const due = formatTime(a.end_time);
      const data = asDict(a.data);
      const link = str(data?.url) || str(a.url);
      const meta = [
        id !== null ? `activityId: ${id}` : "",
        due ? `截止：${due}` : "",
        link ? `連結：${link}` : "",
      ].filter(Boolean);
      lines.push(
        `- [${kind}] ${title}${meta.length ? `（${meta.join("，")}）` : ""}`,
      );

      const uploads = [
        ...extractUploads(a.uploads),
        ...extractUploads(data?.uploads),
      ];
      for (const u of uploads) lines.push(uploadLine(u));
    }
  }

  if (extra.length > 0) {
    lines.push("【其他課程檔案】");
    for (const u of extractUploads(extra)) lines.push(uploadLine(u));
  }
  return lines.join("\n");
}

export function formatBulletins(rawBulletins: unknown[]): string {
  const list = asList(rawBulletins);
  if (list.length === 0) return "這門課目前沒有公告。";
  const lines = [`課程公告（${list.length} 則）：`];
  for (const b of list) {
    const title = str(b.title) || "無標題公告";
    const created = formatTime(b.created_at ?? b.updated_at);
    const author = str(asDict(b.author)?.name) || str(b.author_name);
    const meta = [created, author ? `發布者：${author}` : ""].filter(Boolean);
    lines.push(`- ${title}${meta.length ? `（${meta.join("，")}）` : ""}`);
    const body = htmlToText(str(b.content) || str(b.body));
    if (body) lines.push(`  ${clip(body, 600)}`);
    for (const u of extractUploads(b.uploads)) lines.push(uploadLine(u));
  }
  return lines.join("\n");
}

export function formatExams(rawExams: unknown[]): string {
  const list = asList(rawExams);
  if (list.length === 0) return "這門課目前沒有測驗或考試。";
  const lines = [`測驗／考試（${list.length} 項）：`];
  for (const e of list) {
    const id = num(e.id);
    const title = str(e.title) || "未命名測驗";
    const start = formatTime(e.start_time);
    const end = formatTime(e.end_time);
    const status = submitStatusText(e);
    const score = scalar(e.score);
    const meta = [
      id !== null ? `activityId: ${id}` : "",
      start ? `開始：${start}` : "",
      end ? `截止：${end}` : "",
      status,
      score ? `分數：${score}` : "",
    ].filter(Boolean);
    lines.push(`- ${title}（${meta.join("，")}）`);
  }
  return lines.join("\n");
}

export function formatScores(raw: unknown): string {
  if (Array.isArray(raw)) {
    const list = asList(raw);
    if (list.length === 0) return "這門課目前沒有公開的成績紀錄。";
    const lines = [`成績紀錄（${list.length} 項）：`];
    for (const s of list) {
      const title =
        str(s.title) || str(s.name) || str(s.activity_title) || "項目";
      const score = scalar(s.score) || scalar(s.final_score) || "尚未評分";
      const fullVal = scalar(s.full_score);
      const full = fullVal ? ` / ${fullVal}` : "";
      lines.push(`- ${title}：${score}${full}`);
    }
    return lines.join("\n");
  }
  const obj = asDict(raw);
  if (!obj) return "這門課目前沒有公開的成績紀錄。";
  const lines: string[] = [];
  const finalScore = scalar(obj.final_score);
  if (finalScore) lines.push(`總成績：${finalScore}`);
  for (const key of [
    "homework_scores",
    "exam_scores",
    "rollcall_scores",
    "custom_scores",
    "scores",
    "items",
  ]) {
    const arr = asList(obj[key]);
    if (arr.length === 0) continue;
    for (const item of arr) {
      const title =
        str(item.title) || str(item.name) || str(item.activity_title) || key;
      const score = scalar(item.score) || "尚未評分";
      lines.push(`- ${title}：${score}`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : "這門課目前沒有公開的成績紀錄。";
}

export function formatActivityDetail(raw: unknown): string {
  const a = asDict(raw);
  if (!a) return "找不到這個活動或作業的詳細內容。";
  const id = num(a.id);
  const title = str(a.title) || "未命名活動";
  const kind = ACTIVITY_TYPES[str(a.type)] ?? (str(a.type) || "活動");
  const start = formatTime(a.start_time);
  const end = formatTime(a.end_time);
  const status = submitStatusText(a);
  const score = scalar(a.score);
  const lines = [
    `[${kind}] ${title}${id !== null ? `（activityId: ${id}）` : ""}`,
  ];
  const timing = [
    start ? `開放：${start}` : "",
    end ? `截止：${end}` : "",
    status,
    score ? `分數：${score}` : "",
  ].filter(Boolean);
  if (timing.length) lines.push(timing.join("｜"));

  const data = asDict(a.data);
  const link = str(data?.url) || str(a.url);
  if (link) lines.push(`連結：${link}`);

  const desc = htmlToText(
    str(data?.description) ||
      str(a.description) ||
      str(data?.content) ||
      str(a.content),
  );
  if (desc) lines.push(`\n說明：\n${desc}`);

  const uploads = [
    ...extractUploads(a.uploads),
    ...extractUploads(data?.uploads),
  ];
  if (uploads.length > 0) {
    lines.push("\n附件／檔案：");
    for (const u of uploads) lines.push(uploadLine(u));
  }
  return lines.join("\n");
}
