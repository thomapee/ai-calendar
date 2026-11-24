import { useState } from "react";
import { Button, Field, inputClass, useInlineError } from "../ui";

/**
 * 「繳交到 TronClass」 for a linked 作業: pick files from its 產出 (all checked), add an optional
 * 留言, then 送出. Main uploads and submits, and marks the 作業 已繳交. Self-contained so it can
 * move anywhere.
 */
export function SubmitToTronClass({ assignmentId }: { assignmentId: string }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { error, setError } = useInlineError();

  async function open() {
    setDone(null);
    const r = await window.api.listFiles("產出", assignmentId);
    if (!r.ok) return setError(r.error);
    setError(null);
    const names = r.value.files.filter((f) => !f.isFolder).map((f) => f.name);
    setFiles(names);
    setChosen(new Set(names));
    setComment("");
  }

  async function send() {
    setBusy(true);
    try {
      const r = await window.api.submitToTronClass({
        assignmentId,
        files: (files ?? []).filter((n) => chosen.has(n)),
        comment,
      });
      if (!r.ok) return setError(r.error);
      setError(null);
      setDone(r.value);
      setFiles(null);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (name: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <section className="flex flex-col gap-2 text-[13px]">
      {files === null ? (
        <Button className="self-start" onClick={() => void open()}>
          繳交到 TronClass
        </Button>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <p className="font-semibold">繳交到 TronClass</p>
          {files.length === 0 ? (
            <p className="text-ink-soft">「產出」裡沒有檔案，可以只送留言。</p>
          ) : (
            files.map((name) => (
              <label key={name} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={chosen.has(name)}
                  onChange={() => toggle(name)}
                />
                {name}
              </label>
            ))
          )}
          <Field label="留言">
            <textarea
              className={`${inputClass} h-20 resize-y py-2`}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          <div className="flex gap-1">
            <Button
              variant="primary"
              disabled={busy || (chosen.size === 0 && comment.trim() === "")}
              onClick={() => void send()}
            >
              {busy ? "送出中…" : "送出"}
            </Button>
            <Button disabled={busy} onClick={() => setFiles(null)}>
              取消
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {done && <p className="text-ink-soft">{done}</p>}
    </section>
  );
}
