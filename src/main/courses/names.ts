const INVALID = /[<>:"/\\|?*\u0000-\u001f]/g;
const MAX_LENGTH = 100;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** A 課程 or 作業 name turned into a folder name Windows accepts. */
export function folderName(name: string): string {
  let out = name
    .replace(INVALID, "_")
    .slice(0, MAX_LENGTH)
    .replace(/[. ]+$/, "");
  out = out.replace(
    RESERVED,
    (_m, device: string, dot: string) => `${device}_${dot}`,
  );
  return out.trim() === "" ? "_" : out;
}

/** `base`, or `base (2)`, `base (3)`… when taken; Windows names ignore case. */
export function uniqueName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
