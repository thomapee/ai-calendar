import { useEffect, useState } from "react";
import type { TronClassProgress } from "../../../shared/tronclass";
import { NOTICES_CHANGED } from "../notices";
import { Button } from "../ui";

/**
 * 「登入課程」: one click, no AI; main brings in the courses and 作業, which show on the page.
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
      const first = r.ok ? r.value.errors[0] : null;
      if (!r.ok) onMessage(r.error);
      else if (first) {
        const more =
          r.value.errors.length > 1 ? `等 ${r.value.errors.length} 項` : "";
        onMessage(`無法讀取 ${first.course}：${first.message}${more}`);
      }
    } finally {
      setBusy(false);
      window.dispatchEvent(new Event(NOTICES_CHANGED));
    }
  }

  return (
    <Button onClick={() => void check()} disabled={busy}>
      {!busy
        ? "登入課程"
        : progress
          ? `讀取課程 ${progress.done}/${progress.total}`
          : "登入中…"}
    </Button>
  );
}
