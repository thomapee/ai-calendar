import { useEffect, useState } from "react";
import type { AppState } from "../../shared/api";

/** The app's state from the main process, kept current; the notice is held until dismissed. */
export function useAppState() {
  const [state, setState] = useState<AppState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // Listening starts first; a state pushed before the first read answers is the newer one.
    let pushed = false;
    const off = window.api.onState((s) => {
      pushed = true;
      setState(s);
      // Something the main process tells the student meanwhile, such as a failed TronClass sync.
      if (s.notice) setNotice(s.notice);
    });
    void window.api.getState().then((s) => {
      if (!alive) return;
      if (!pushed) setState(s);
      if (s.notice) setNotice(s.notice);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  return { state, notice, dismissNotice: () => setNotice(null) };
}
