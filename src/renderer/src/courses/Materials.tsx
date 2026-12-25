import { useCallback, useEffect, useEffectEvent, useState } from "react";
import type { FileEntry } from "../../../shared/types";
import { useAiRunning } from "../agent";
import { Button, report } from "../ui";
import { FILES_CHANGED } from "./download";

/**
 * A course's 教材 file names; clicking one opens it. The folder is read when shown, when a 下載
 * or an AI run ends (either may have fetched 教材) and when the window regains focus (the student
 * may have changed the folder in File Explorer). A reply overtaken by a newer read is ignored.
 */
export function Materials({
  courseId,
  onAskAi,
  onMessage,
}: {
  courseId: string;
  /** Opens the AI on this 教材 in a new conversation. */
  onAskAi: (name: string) => void;
  onMessage: (message: string) => void;
}) {
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  // Each bump is one more read.
  const [reads, setReads] = useState(0);
  const reload = useCallback(() => setReads((n) => n + 1), []);
  const reportError = useEffectEvent(onMessage);

  const running = useAiRunning();
  const [wasRunning, setWasRunning] = useState(running);
  if (running !== wasRunning) {
    setWasRunning(running);
    if (!running) reload();
  }

  useEffect(() => {
    let current = true;
    void window.api.listFiles("教材", courseId).then((r) => {
      if (!current) return;
      if (r.ok) setFiles(r.value.files);
      else reportError(r.error);
    });
    return () => {
      current = false;
    };
  }, [courseId, reads]);

  useEffect(() => {
    window.addEventListener("focus", reload);
    window.addEventListener(FILES_CHANGED, reload);
    return () => {
      window.removeEventListener("focus", reload);
      window.removeEventListener(FILES_CHANGED, reload);
    };
  }, [reload]);

  if (files === null) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[15px] font-semibold">教材</h2>
      {files.length === 0 ? (
        <p className="text-[13px] text-ink-soft">沒有教材。</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {files.map((f) => (
            <li
              key={f.name}
              className="flex items-center pr-1.5 hover:bg-ink/4"
            >
              <button
                type="button"
                onClick={() =>
                  void report(
                    window.api.openMaterial(courseId, f.name),
                    onMessage,
                  )
                }
                className="min-w-0 flex-1 truncate px-3 py-2 text-left text-[14px]"
              >
                {f.isFolder ? `${f.name}\\` : f.name}
              </button>
              <Button
                aria-label={`問 AI：${f.name}`}
                onClick={() => onAskAi(f.name)}
              >
                問 AI
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
