/** Client-safe limits and messages shared by calendar import on both sides. */

/** Largest calendar accepted, by upload or subscription. */
export const ICS_MAX_BYTES = 5 * 1024 * 1024;
export const ICS_TOO_BIG = "檔案太大（上限 5 MB）";

/** Import and export window: local today − 7 days through today + 180 days. */
export const WINDOW_PAST_DAYS = 7;
export const WINDOW_FUTURE_DAYS = 180;

/** A subscribed calendar older than this is refreshed automatically. */
export const SOURCE_STALE_MS = 6 * 3_600_000;
