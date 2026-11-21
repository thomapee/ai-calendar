import { useEffect, useState } from "react";
import type { AppState } from "../../shared/api";

/** The app's state from the main process, kept current; the notice is held until dismissed. */
export function useAppState() {
  const [state, setState] = useState<AppState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void window.api.getState().then((s) => {
      if (!alive) return;
      setState(s);
      setNotice(s.notice);
    });
    const off = window.api.onState((s) => setState(s));
    return () => {
      alive = false;
      off();
    };
  }, []);

  return { state, notice, dismissNotice: () => setNotice(null) };
}
