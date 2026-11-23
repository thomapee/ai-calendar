import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../ui/Button";

type Props = {
  running: boolean;
  /** Resolves true when the message was accepted. */
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  /** Focuses the box each time this number changes (and at the start when above 0). */
  focusKey?: number;
  /** Replaces the box's text and focuses it whenever `id` changes (so equal text can come twice). */
  draft?: { text: string; id: number };
};

/** Enter inside an input method's candidate window confirms text; it must not send. */
const composing = (e: KeyboardEvent) =>
  e.nativeEvent.isComposing || e.keyCode === 229;

/** The message box. It stays usable while the AI works: sending then steers the run. */
export function Composer({
  running,
  onSend,
  onStop,
  focusKey = 0,
  draft,
}: Props) {
  const [text, setText] = useState(draft?.text ?? "");
  // A new draft replaces the text (set during render, so the box never shows the old one).
  const [draftId, setDraftId] = useState(draft?.id);
  if (draft && draft.id !== draftId) {
    setDraftId(draft.id);
    setText(draft.text);
  }
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusKey > 0) box.current?.focus();
  }, [focusKey]);
  const draftKey = draft?.id;
  useEffect(() => {
    if (draftKey !== undefined) box.current?.focus();
  }, [draftKey]);
  // A send in flight: a second Enter must not send the message again.
  const sending = useRef(false);

  async function send() {
    const message = text.trim();
    if (message === "" || sending.current) return;
    sending.current = true;
    try {
      // Keep what was typed while waiting.
      if (await onSend(message))
        setText((now) => (now.trim() === message ? "" : now));
    } finally {
      sending.current = false;
    }
    box.current?.focus();
  }

  return (
    <div className="flex items-end gap-2 border-t border-line p-3">
      <textarea
        ref={box}
        aria-label="給 AI 的訊息"
        rows={2}
        value={text}
        placeholder="輸入訊息，Enter 送出，Shift+Enter 換行"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || composing(e)) return;
          e.preventDefault();
          void send();
        }}
        className="max-h-40 min-h-[52px] flex-1 resize-none rounded-md border border-line-strong bg-surface px-2.5 py-2 text-[14px] outline-none focus:border-ink"
      />
      <div className="flex flex-col gap-1">
        {running && <Button onClick={onStop}>停止</Button>}
        <Button
          variant="primary"
          disabled={text.trim() === ""}
          onClick={() => void send()}
        >
          送出
        </Button>
      </div>
    </div>
  );
}
