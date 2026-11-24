import { useState } from "react";

/**
 * A field saved when the student leaves it. Untouched, it follows the saved value, so 復原 and
 * the AI's changes show at once; once typed in, the student's text wins until it is saved, so
 * nothing being typed is ever lost.
 */
export function useDraft(saved: string) {
  const [s, setS] = useState({ value: saved, saved, dirty: false });
  if (s.saved !== saved)
    setS({ value: s.dirty ? s.value : saved, saved, dirty: s.dirty });

  return {
    value: s.value,
    set: (value: string) => setS((c) => ({ ...c, value, dirty: true })),
    /** Saves a changed value with `save`; when that fails, the saved value comes back. */
    async commit(save: (value: string) => Promise<boolean>) {
      if (!s.dirty) return;
      const sent = s.value;
      const ok = sent === s.saved || (await save(sent));
      // Text typed while the save was on its way stays a draft.
      setS((c) =>
        c.value !== sent
          ? c
          : { ...c, value: ok ? c.value : c.saved, dirty: false },
      );
    },
  };
}
