import { useState } from "react";
import type { AgyPermission } from "../../../shared/agent";
import { Button } from "../ui";

/** Antigravity's question before it acts; its own options are the answers. */
export function AgyPermissionCard({
  request,
  onAnswer,
}: {
  request: AgyPermission;
  onAnswer: (id: string, optionId: string) => Promise<unknown>;
}) {
  // One answer per card: a second click must not send it again.
  const [busy, setBusy] = useState(false);
  const answer = (optionId: string) => {
    setBusy(true);
    void onAnswer(request.id, optionId).finally(() => setBusy(false));
  };

  return (
    <section
      aria-label="Antigravity 的詢問"
      className="mx-3 mb-2 rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-[13px]"
    >
      <h3 className="font-semibold">Antigravity 要先問你</h3>
      {request.title !== "" && (
        <p className="mt-1 font-mono text-[12px] break-all whitespace-pre-wrap">
          {request.title}
        </p>
      )}
      <div className="mt-2 flex flex-wrap justify-end gap-1">
        {request.options.map((o) => (
          <Button key={o.id} disabled={busy} onClick={() => answer(o.id)}>
            {o.name}
          </Button>
        ))}
      </div>
    </section>
  );
}
