import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AiContext } from "../../shared/agent";
import { CoursesPage } from "./courses/CoursesPage";
import { SettingsScreen } from "./settings/SettingsScreen";
import { AgentPanel, type Handover } from "./agent";
import { AppHeader, type Page } from "./ui/AppHeader";
import { useAppState } from "./use-app-state";
import { WeekPage } from "./week/WeekPage";

/** Where the student is: a page, and on the 課程 page the course and 作業 open. */
export type Screen = {
  page: Page | "settings";
  courseId: string | null;
  assignmentId: string | null;
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);

export function App() {
  const { state, notice, dismissNotice } = useAppState();
  const [screen, setScreen] = useState<Screen>({
    page: "week",
    courseId: null,
    assignmentId: null,
  });
  // The id tells two toasts with the same text apart, so each gets its full time.
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  const showMessage = useCallback(
    (text: string | null) =>
      setToast((t) => (text === null ? null : { text, id: (t?.id ?? 0) + 1 })),
    [],
  );
  const [historyVersion, setHistoryVersion] = useState(0);
  // The page 設定 returns to.
  const [backTo, setBackTo] = useState<Page>("week");
  // Stays open across pages.
  const [aiOpen, setAiOpen] = useState(false);
  // What the panel sends along with each message, and a message handed over for the panel to
  // send (or, without a key, draft). Kept here so it outlives the panel, which 設定 unmounts.
  const [aiContext, setAiContext] = useState<AiContext>({});
  const [handover, setHandover] = useState<Handover | null>(null);
  const handoverId = useRef(0);
  const [aiFocusKey, setAiFocusKey] = useState(0);
  const aiRunning = useRef(false);
  const aiOpening = useRef(false);
  const dataAtRunStart = useRef(state?.data);

  // Follows the conversation's running flag. When a run that changed the data ends, bump
  // historyVersion so open forms show the AI's changes. A run that changed nothing leaves them
  // alone: a form may hold what the student is typing. (File lists reload on their own.)
  const note = useEffectEvent((running: boolean) => {
    const was = aiRunning.current;
    aiRunning.current = running;
    if (!was && running) dataAtRunStart.current = state?.data;
    if (was && !running && state?.data !== dataAtRunStart.current)
      setHistoryVersion((v) => v + 1);
  });
  useEffect(() => {
    const off = window.api.onAgent((e) => {
      if (e.type === "view") note(e.view.running);
    });
    void window.api.agentView().then((r) => {
      if (r.ok && !aiRunning.current) aiRunning.current = r.value.running;
    });
    return off;
  }, []);

  /** Opens the panel; nothing is started or sent while the AI is running. */
  async function openAi({
    context,
    fresh,
    send,
  }: {
    context?: AiContext;
    fresh?: boolean;
    send?: string;
  }) {
    // A second click while the first is still opening the conversation does nothing.
    if (aiOpening.current) return;
    aiOpening.current = true;
    try {
      setAiOpen(true);
      const running = aiRunning.current;
      if (fresh && !running) {
        const r = await window.api.agentNew();
        if (!r.ok) return showMessage(r.error);
        setAiContext(context ?? {});
      } else if (context) setAiContext((c) => ({ ...c, ...context }));
      if (send && !running)
        setHandover({ text: send, mode: "send", id: ++handoverId.current });
      else if (!send) setAiFocusKey((k) => k + 1);
    } finally {
      aiOpening.current = false;
    }
  }

  async function undoRedo(which: "undo" | "redo") {
    const r = await window.api[which]();
    if (r.ok && r.value) {
      setHistoryVersion((v) => v + 1);
      showMessage(`${which === "undo" ? "已復原" : "已重做"}：${r.value}`);
    } else if (!r.ok) showMessage(r.error);
  }

  // Bound once at mount; always runs the latest undoRedo.
  const onUndoRedo = useEffectEvent((which: "undo" | "redo") => {
    void undoRedo(which);
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.repeat || isTyping(e.target)) return;
      // An open dialog (the 行程 editor) keeps the shortcut to itself.
      if (document.querySelector('[role="dialog"]')) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) onUndoRedo("undo");
      else if (key === "y" || (key === "z" && e.shiftKey)) onUndoRedo("redo");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!state) return null;

  const go = (next: Partial<Screen>) => setScreen((s) => ({ ...s, ...next }));
  const openAssignment = (assignmentId: string) => {
    const a = state.data.assignments.find((x) => x.id === assignmentId);
    if (a) setScreen({ page: "courses", courseId: a.courseId, assignmentId });
  };

  if (screen.page === "settings")
    return <SettingsScreen state={state} onBack={() => go({ page: backTo })} />;

  const page = screen.page;
  const openSettings = () => {
    setBackTo(page);
    go({ page: "settings" });
  };
  const aiPanel = aiOpen ? (
    <AgentPanel
      onOpenSettings={openSettings}
      data={state.data}
      context={aiContext}
      onClearContext={(key) =>
        setAiContext((c) => {
          const next = { ...c };
          delete next[key];
          return next;
        })
      }
      handover={handover}
      onHandover={setHandover}
      focusKey={aiFocusKey}
    />
  ) : undefined;
  const header = (controls?: ReactNode) => (
    <AppHeader
      page={page}
      onPage={(p) => go({ page: p })}
      canUndo={state.canUndo}
      canRedo={state.canRedo}
      onUndo={() => void undoRedo("undo")}
      onRedo={() => void undoRedo("redo")}
      onSettings={openSettings}
      aiOpen={aiOpen}
      onToggleAi={() => setAiOpen(!aiOpen)}
    >
      {controls}
    </AppHeader>
  );

  // One layout for every page, so the AI panel is not remounted when the page changes.
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        {page === "courses" ? (
          <CoursesPage
            state={state}
            header={header}
            courseId={screen.courseId}
            assignmentId={screen.assignmentId}
            historyVersion={historyVersion}
            onAskAi={(assignmentId, send) =>
              void openAi({ context: { assignmentId }, fresh: true, send })
            }
            onSelect={(courseId, assignmentId = null) =>
              go({ courseId, assignmentId })
            }
            toast={toast}
            onMessage={showMessage}
          />
        ) : (
          <WeekPage
            state={state}
            notice={notice}
            onDismissNotice={dismissNotice}
            header={header}
            onOpenAssignment={openAssignment}
            showAssignments={!aiOpen}
            onAskAi={(range, text) =>
              void openAi({ context: { range }, send: text || undefined })
            }
            toast={toast}
            onMessage={showMessage}
          />
        )}
      </div>
      {aiPanel}
    </div>
  );
}
