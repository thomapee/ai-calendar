import { useState } from "react";
import type { SubmitRequest } from "../../../shared/agent";
import { Button } from "../ui";

/** The hand-in the AI asked for; nothing goes to TronClass until 確認繳交 is pressed. */
export function SubmitCard({
  request,
  onAnswer,
}: {
  request: SubmitRequest;
  onAnswer: (id: string, yes: boolean) => Promise<unknown>;
}) {
  // One answer per card: a second click must not send it again.
  const [busy, setBusy] = useState(false);
  const answer = (yes: boolean) => {
    setBusy(true);
    void onAnswer(request.id, yes).finally(() => setBusy(false));
  };

  return (
    <section
      aria-label="確認繳交"
      className="mx-3 mb-2 rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-[13px]"
    >
      <h3 className="font-semibold">繳交到 TronClass</h3>
      <p className="mt-1 text-ink-soft">
        {request.course}・{request.assignment}
      </p>
      {request.files.length > 0 && (
        <ul className="mt-1.5 list-disc pl-5">
          {request.files.map((f) => (
            <li key={f} className="break-all">
              {f}
            </li>
          ))}
        </ul>
      )}
      {request.comment !== "" && (
        <p className="mt-1.5 whitespace-pre-wrap">留言：{request.comment}</p>
      )}
      <p className="mt-1.5 text-[12px] text-ink-soft">繳交後無法收回。</p>
      <div className="mt-2 flex justify-end gap-1">
        <Button disabled={busy} onClick={() => answer(false)}>
          取消
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => answer(true)}>
          確認繳交
        </Button>
      </div>
    </section>
  );
}
