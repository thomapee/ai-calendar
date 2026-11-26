import { useRef } from "react";
import type { Result } from "../../../shared/api";
import type { FileKind } from "../../../shared/types";
import { Button, report, useFileDrop } from "../ui";
import { useFiles } from "./use-files";

type Props = {
  kind: FileKind;
  /** The course id for 教材, the 作業 id for 附件 and 產出. */
  id: string;
  title: string;
  onMessage: (message: string) => void;
  /** Shown under the title, such as what the folder is for. */
  hint?: string;
};

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A folder's files: add by dropping or picking (copies), open, or send to the Recycle Bin. */
export function FileList({ kind, id, title, onMessage, hint }: Props) {
  const { listing, reload } = useFiles(kind, id, onMessage);
  const picker = useRef<HTMLInputElement>(null);

  /** Opening changes nothing in the folder; anything else reads the list again. */
  const open = (call: Promise<Result<unknown>>) => void report(call, onMessage);
  const change = (call: Promise<Result<unknown>>) =>
    void report(call, onMessage).then(reload);

  const add = (files: FileList | File[]) => {
    const paths = [...files].map((f) => window.api.pathForFile(f));
    if (paths.length > 0) change(window.api.addFiles(kind, id, paths));
  };
  const drop = useFileDrop(add);

  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {listing && (
          <>
            <Button
              className="ml-auto"
              onClick={() => open(window.api.openFolder(kind, id))}
            >
              開啟資料夾
            </Button>
            <Button onClick={() => picker.current?.click()}>加入檔案</Button>
          </>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label={`加入${title}`}
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      {hint && <p className="mb-2 text-[12px] text-ink-soft">{hint}</p>}

      {listing && (
        <div
          {...drop.handlers}
          className={
            "rounded-lg border border-dashed transition-colors " +
            (drop.over ? "border-ink bg-today" : "border-line-strong")
          }
        >
          {listing.files.length === 0 ? (
            <p className="px-3 py-5 text-center text-[13px] text-ink-faint">
              把檔案拖到這裡，或按「加入檔案」
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {listing.files.map((f) => (
                <li
                  key={f.name}
                  className="group flex items-center gap-3 px-3 py-1.5 text-[13px]"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left hover:underline"
                    title="開啟"
                    onClick={() => open(window.api.openFile(kind, id, f.name))}
                  >
                    {f.isFolder ? `${f.name}\\` : f.name}
                  </button>
                  {!f.isFolder && (
                    <span className="font-num text-[12px] text-ink-faint tabular-nums">
                      {size(f.size)}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`把 ${f.name} 移到資源回收筒`}
                    title="移到資源回收筒"
                    className="rounded px-1.5 text-ink-faint opacity-0 group-hover:opacity-100 hover:bg-danger/8 hover:text-danger focus:opacity-100"
                    onClick={() =>
                      change(window.api.trashFile(kind, id, f.name))
                    }
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
