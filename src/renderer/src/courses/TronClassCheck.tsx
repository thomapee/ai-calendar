import { useEffect, useState } from "react";
import {
  checkProblem,
  type TronClassProgress,
} from "../../../shared/tronclass";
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
  const [progress, setProgress] = useState<TronClassProgress | null>(null);

  useEffect(() => window.api.onTronClassProgress(setProgress), []);

  async function check() {
    setBusy(true);
    setProgress(null);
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
      {!busy
        ? "重新整理作業"
        : progress
          ? `讀取課程 ${progress.done}/${progress.total}`
          : "重新整理中…"}
    </Button>
  );
}
