import type { ReactNode } from "react";

export const inputClass =
  "h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[14px] text-ink outline-none focus:border-ink";

/** A labelled form control; the label names the control for screen readers and tests. */
export function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="text-[12px] text-ink-soft">{label}</span>
      {children}
    </label>
  );
}
