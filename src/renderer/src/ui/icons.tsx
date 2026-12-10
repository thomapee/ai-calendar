import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number };

function Icon({ size = 18, ...props }: IconProps & { d: string }) {
  const { d, ...rest } = props;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={d} />
    </svg>
  );
}

/** A curved arrow pointing back. */
export const UndoIcon = (p: IconProps) => (
  <Icon d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" {...p} />
);

/** A curved arrow pointing forward. */
export const RedoIcon = (p: IconProps) => (
  <Icon d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" {...p} />
);

/** A paper clip. */
export const PaperclipIcon = (p: IconProps) => (
  <Icon
    d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"
    {...p}
  />
);

/** A page with a folded corner. */
export const FileIcon = (p: IconProps) => (
  <Icon
    d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.7.7l3.6 3.6A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2zM14 2v5a1 1 0 0 0 1 1h5"
    {...p}
  />
);

/** A padlock. */
export const LockIcon = (p: IconProps) => (
  <Icon
    d="M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4"
    {...p}
  />
);

/** A shield with an exclamation mark. */
export const ShieldAlertIcon = (p: IconProps) => (
  <Icon
    d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM12 8v4M12 16h.01"
    {...p}
  />
);

/** A check mark. */
export const CheckIcon = (p: IconProps) => <Icon d="M20 6 9 17l-5-5" {...p} />;

/** A downward chevron. */
export const ChevronDownIcon = (p: IconProps) => (
  <Icon d="m6 9 6 6 6-6" {...p} />
);
