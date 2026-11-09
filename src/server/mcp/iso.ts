import { TZDate } from "@date-fns/tz";
import { ToolError } from "./protocol";

const ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const NO_OFFSET = "時間需包含時區，例如 +08:00";
const BAD_TIME = "時間格式不正確，例如 2026-11-12T14:00:00+08:00";

const pad = (n: number): string => String(n).padStart(2, "0");

/** ISO-8601 with the zone's offset and whole seconds, e.g. 2026-11-12T14:00:00+08:00. */
export function toIso(ms: number, tz: string): string {
  const z = new TZDate(ms, tz);
  const offset = -z.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return (
    `${z.getFullYear()}-${pad(z.getMonth() + 1)}-${pad(z.getDate())}` +
    `T${pad(z.getHours())}:${pad(z.getMinutes())}:${pad(z.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** Epoch ms of an ISO-8601 time. Throws a ToolError when the offset is missing or the time invalid. */
export function parseIso(s: string): number {
  if (!ISO_RE.test(s)) {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s))
      throw new ToolError(NO_OFFSET);
    throw new ToolError(BAD_TIME);
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) throw new ToolError(BAD_TIME);
  return ms;
}
