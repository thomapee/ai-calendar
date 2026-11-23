import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "plain" | "danger";

const STYLES: Record<Variant, string> = {
  primary: "bg-ink text-surface hover:bg-ink/85",
  plain: "text-ink hover:bg-ink/6",
  danger: "text-danger hover:bg-danger/8",
};

export function Button({
  variant = "plain",
  icon = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  /** A square button that holds an icon; give it an `aria-label`. */
  icon?: boolean;
}) {
  return (
    <button
      type="button"
      className={`h-8 shrink-0 rounded-md ${icon ? "flex w-8 items-center justify-center" : "px-3"} text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent ${STYLES[variant]} ${className}`}
      {...props}
    />
  );
}
