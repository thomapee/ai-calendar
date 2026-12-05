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

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

/** The character a numeric entity names; the entity as written when it names none. */
const codePoint = (entity: string, n: number): string =>
  n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : entity;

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
    .replace(/&#x([0-9a-f]+);/gi, (m, hex: string) =>
      codePoint(m, parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (m, dec: string) => codePoint(m, parseInt(dec, 10)))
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

/**
 * The open (current-semester) courses. Only when no course says whether it is closed are all of
 * them taken; between semesters, when every course is closed, there are none.
 */
export function activeCourses(rawCourses: unknown[]): Dict[] {
  const courses = asList(rawCourses);
  return courses.some((c) => typeof c.is_closed === "boolean")
    ? courses.filter((c) => c.is_closed !== true)
    : courses;
}
