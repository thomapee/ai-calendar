import { FileIcon } from "../ui";

type Props = {
  name: string;
  isImage: boolean;
  /** An image's preview (a data URL or object URL). */
  thumbnail?: string | null;
};

/** The picture or file icon that leads a chip. */
function Lead({ isImage, thumbnail, size }: Props & { size: string }) {
  if (isImage && thumbnail)
    return (
      <img
        src={thumbnail}
        alt=""
        className={`${size} shrink-0 rounded object-cover`}
      />
    );
  return <FileIcon size={18} className="shrink-0 text-ink-soft" />;
}

/** A file waiting in the message box: picture or icon, name, and × to take it out. */
export function PendingChip({
  onRemove,
  ...file
}: Props & { onRemove: () => void }) {
  return (
    <span className="flex h-9 max-w-full items-center gap-1.5 rounded-md border border-line-strong bg-surface pr-1 pl-1.5 text-[12px]">
      <Lead {...file} size="size-6" />
      <span className="truncate">{file.name}</span>
      <button
        type="button"
        aria-label={`移除 ${file.name}`}
        onClick={onRemove}
        className="rounded px-1 text-ink-faint hover:bg-ink/8 hover:text-ink"
      >
        ×
      </button>
    </span>
  );
}

/** A file of a sent message: click to open it in its default app; greyed when it is gone. */
export function SentChip({
  missing,
  onOpen,
  ...file
}: Props & { missing: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      disabled={missing}
      onClick={onOpen}
      className="flex max-w-full items-center gap-2 rounded-md border border-line-strong bg-surface p-1 pr-2 text-left text-[12px] hover:bg-ink/6 disabled:opacity-50 disabled:hover:bg-surface"
    >
      <Lead {...file} size="h-12 max-w-24" />
      <span className="min-w-0">
        <span className="block truncate">{file.name}</span>
        {missing && <span className="block text-ink-faint">檔案已不在</span>}
      </span>
    </button>
  );
}
