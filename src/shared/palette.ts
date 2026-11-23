/** The one palette for 課程 and 類別 colours: calm, distinct hues. */
export const PALETTE = [
  "#4f7cff",
  "#a259ff",
  "#ff8a3d",
  "#1fb889",
  "#e5484d",
  "#d6a01d",
  "#2bb0c9",
  "#8a94a6",
] as const;

/** The first palette colour not in `used`, cycling once all are taken. */
export function nextColor(used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toLowerCase()));
  return (
    PALETTE.find((c) => !taken.has(c)) ?? PALETTE[used.length % PALETTE.length]!
  );
}
