// Electron-free: validates the agent view's rect sent by the planner renderer.

export type Rect = { x: number; y: number; width: number; height: number };

const KEYS = ["x", "y", "width", "height"] as const;

/**
 * The rect for `WebContentsView.setBounds`, or null unless every field is a finite,
 * non-negative number. Rounded to whole pixels and clamped to the window's content size.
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
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
    values.push(Math.round(v));
  }
  const [x0, y0, w0, h0] = values as [number, number, number, number];
  const x = Math.min(x0, content.width);
  const y = Math.min(y0, content.height);
  return {
    x,
    y,
    width: Math.min(w0, content.width - x),
    height: Math.min(h0, content.height - y),
  };
}
