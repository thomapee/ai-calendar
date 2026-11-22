import { useCallback, useEffect, useState } from "react";
import type {
  AgentView,
  AssistantView,
  ConversationSummary,
} from "../../../shared/agent";

/** The open conversation from the main process, kept current by its events. */
export function useAgent() {
  const [view, setView] = useState<AgentView | null>(null);
  const [live, setLive] = useState<AssistantView | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);

  useEffect(() => {
    let alive = true;
    // Subscribe first so no event between the first load and now is missed.
    const off = window.api.onAgent((e) => {
      if (e.type === "view") {
        setView(e.view);
        setLive(null);
      } else setLive(e.message);
    });
    void window.api.agentView().then((r) => {
      if (alive && r.ok) setView((current) => current ?? r.value);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const refreshConversations = useCallback(
    () =>
      window.api.agentConversations().then((r) => {
        if (r.ok) setConversations(r.value);
      }),
    [],
  );

  return { view, live, conversations, refreshConversations };
}
