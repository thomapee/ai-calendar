import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, PaperclipIcon } from "../ui";
import { PendingChip } from "./AttachmentChip";
import type { Pending } from "./use-attachments";

type Props = {
  running: boolean;
  /** Resolves true when the message was accepted. */
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  /** The files attached so far; with them the message may have no text. */
  attachments: Pending[];
  /** Files pasted into the box or picked with the paper clip. */
  onAttach: (files: File[]) => void;
  onRemoveAttachment: (id: number) => void;
  /** Focuses the box each time this number changes (and at the start when above 0). */
  focusKey?: number;
  /** The box starts with this text and focus (a message handed over while there was no key). */
  initialText?: string;
};

/** Enter inside an input method's candidate window confirms text; it must not send. */
const composing = (e: KeyboardEvent) =>
  e.nativeEvent.isComposing || e.keyCode === 229;

/** The message box. It stays usable while the AI works: sending then steers the run. */
export function Composer({
  running,
  onSend,
  onStop,
  attachments,
  onAttach,
  onRemoveAttachment,
  focusKey = 0,
  initialText = "",
}: Props) {
  const [text, setText] = useState(initialText);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusKey > 0) box.current?.focus();
  }, [focusKey]);
  // A send in flight: a second Enter must not send the message again.
  const sending = useRef(false);

  async function send() {
    const message = text.trim();
    if ((message === "" && attachments.length === 0) || sending.current) return;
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
    <div className="border-t border-line p-3">
      {attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {attachments.map((a) => (
            <PendingChip
              key={a.id}
              name={a.name}
              isImage={a.isImage}
              thumbnail={a.preview}
              onRemove={() => onRemoveAttachment(a.id)}
            />
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <Button
          icon
          aria-label="附加檔案"
          title="附加檔案"
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon />
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="選擇要附加的檔案"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            // The same file can then be picked again.
            e.target.value = "";
            if (files.length > 0) onAttach(files);
          }}
        />
        <textarea
          ref={box}
          autoFocus={initialText !== ""}
          aria-label="給 AI 的訊息"
          rows={2}
          value={text}
          placeholder="輸入訊息，Enter 送出，Shift+Enter 換行"
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            // A screenshot or a copied file; plain text pastes as usual.
            const files = Array.from(e.clipboardData.files);
            if (files.length === 0) return;
            // Office and web pages put a picture of the text beside the text: the text wins,
            // unless a file on disk was copied (Explorer adds the names as text too).
            const text = e.clipboardData.getData("text/plain");
            if (
              text !== "" &&
              !files.some((f) => window.api.pathForFile(f) !== "")
            )
              return;
            e.preventDefault();
            onAttach(files);
          }}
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
            disabled={text.trim() === "" && attachments.length === 0}
            onClick={() => void send()}
          >
            送出
          </Button>
        </div>
      </div>
    </div>
  );
}
