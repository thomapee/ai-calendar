// Electron-free: validates the agent view's rect sent by the planner renderer.

export type Rect = { x: number; y: number; width: number; height: number };

const KEYS = ["x", "y", "width", "height"] as const;

/**
 * The rect for `WebContentsView.setBounds`, or null unless every field is a finite number and
 * the size is non-negative. Rounded to whole pixels and clipped to the window's content area
 * (a slightly negative x/y, e.g. from sub-pixel layout, becomes 0).
 */
export function checkRect(
  raw: unknown,
  content: { width: number; height: number },
): Rect | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const r = raw as Record<string, unknown>;
  const values: number[] = [];
  for (const key of KEYS) {
    const v = r[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    values.push(Math.round(v));
  }
  const [x0, y0, w0, h0] = values as [number, number, number, number];
  if (w0 < 0 || h0 < 0) return null;
  const clip = (start: number, size: number, limit: number) => {
    const from = Math.min(Math.max(start, 0), limit);
    return [from, Math.max(0, Math.min(start + size, limit) - from)] as const;
  };
  const [x, width] = clip(x0, w0, content.width);
  const [y, height] = clip(y0, h0, content.height);
  return { x, y, width, height };
}
