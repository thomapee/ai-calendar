/** Client-safe limits and messages shared by calendar import on both sides. */

/** Largest calendar accepted, by upload or subscription. */
export const ICS_MAX_BYTES = 5 * 1024 * 1024;
export const ICS_TOO_BIG = "檔案太大（上限 5 MB）";
