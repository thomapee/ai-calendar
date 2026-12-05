import { useState } from "react";
import { checkProblem } from "../../../shared/tronclass";
import { Button } from "../ui";

/**
 * 「重新整理作業」: one click, no AI; main brings in the courses and 作業, which show on the page.
 * Like the 下載 buttons it says nothing when it works; only a failure shows a message.
 */
export function TronClassCheck({
  onMessage,
}: {
  onMessage: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try {
      const r = await window.api.checkTronClass();
      const problem = r.ok ? checkProblem(r.value) : r.error;
      if (problem) onMessage(problem);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button onClick={() => void check()} disabled={busy}>
      {busy ? "重新整理中…" : "重新整理作業"}
    </Button>
  );
}
