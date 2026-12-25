import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AiContext } from "../../shared/agent";
import { CoursesPage } from "./courses";
import { SettingsScreen } from "./settings";
import { AgentPanel, useAiRunning } from "./agent";
import { AppHeader, Button, useToast, type Page } from "./ui";
import { useAppState } from "./use-app-state";
import { WeekPage } from "./week";

/** Where the student is: a page, and on the 課程 page the course and 作業 open. */
type Screen = {
  page: Page | "settings";
  courseId: string | null;
  assignmentId: string | null;
};

/** Inputs that take no text: Ctrl+Z on one is the app's 復原, not the field's. */
const NOT_TEXT = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "range",
  "color",
  "file",
]);
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement
    ? !NOT_TEXT.has(t.type)
    : t instanceof HTMLElement &&
      (["TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);

export function App() {
  const { state, notice, dismissNotice } = useAppState();
  const [screen, setScreen] = useState<Screen>({
    page: "week",
    courseId: null,
    assignmentId: null,
  });
  const { toast, show: showMessage } = useToast();
  // The page 設定 returns to.
  const [backTo, setBackTo] = useState<Page>("week");
  // What the panel sends along with each message.
  const [aiContext, setAiContext] = useState<AiContext>({});
  const [aiFocusKey, setAiFocusKey] = useState(0);
  const aiRunning = useAiRunning();
  const aiOpening = useRef(false);

  /** Puts a 作業 or a 教材 in the panel, in a new conversation; while the AI runs, only the chip changes. */
  async function askAi(context: AiContext) {
    // A second click while the first is still opening the conversation does nothing.
    if (aiOpening.current) return;
    aiOpening.current = true;
    try {
      if (!aiRunning) {
        const r = await window.api.agentNew();
        if (!r.ok) return showMessage(r.error);
      }
      setAiContext(context);
      setAiFocusKey((k) => k + 1);
    } finally {
      aiOpening.current = false;
    }
  }

  async function undoRedo(which: "undo" | "redo") {
    const r = await window.api[which]();
    if (r.ok && r.value) {
      showMessage(`${which === "undo" ? "已復原" : "已重做"}：${r.value}`);
    } else if (!r.ok) showMessage(r.error);
  }

  // Bound once at mount; always runs the latest undoRedo.
  const onUndoRedo = useEffectEvent((which: "undo" | "redo") => {
    // 設定 hides what would change, and the toast that tells.
    if (screen.page !== "settings") void undoRedo(which);
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.repeat || isTyping(e.target)) return;
      // An open dialog (the 行程 editor) keeps the shortcut to itself.
      if (document.querySelector("dialog[open]")) return;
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

  // 設定 covers the pages and leaves them mounted, so the AI panel keeps its draft and attachments.
  const inSettings = screen.page === "settings";
  const page = screen.page === "settings" ? backTo : screen.page;
  const openSettings = () => {
    setBackTo(page);
    go({ page: "settings" });
  };
  const aiPanel = (
    <AgentPanel
      onOpenSettings={openSettings}
      data={state.data}
      context={aiContext}
      onClearContext={() => setAiContext({})}
      focusKey={aiFocusKey}
    />
  );
  const appHeader = (controls?: ReactNode) => (
    <AppHeader
      page={page}
      onPage={(p) => go({ page: p })}
      canUndo={state.canUndo}
      canRedo={state.canRedo}
      onUndo={() => void undoRedo("undo")}
      onRedo={() => void undoRedo("redo")}
      onSettings={openSettings}
    >
      {controls}
    </AppHeader>
  );
  // Under the header of every page, so a failed sync is seen wherever the student is.
  const header = (controls?: ReactNode) => (
    <>
      {appHeader(controls)}
      {notice && (
        <div className="flex items-center gap-3 border-b border-line bg-surface px-5 py-2 text-[13px]">
          <span>{notice}</span>
          <Button className="ml-auto" onClick={dismissNotice}>
            知道了
          </Button>
        </div>
      )}
    </>
  );

  // One layout for every page, so the AI panel is not remounted when the page changes.
  return (
    <>
      {inSettings && (
        <SettingsScreen state={state} onBack={() => go({ page: backTo })} />
      )}
      <div className={`h-full ${inSettings ? "hidden" : "flex"}`}>
        <div className="flex min-w-0 flex-1 flex-col">
          {page === "courses" ? (
            <CoursesPage
              state={state}
              header={header}
              courseId={screen.courseId}
              assignmentId={screen.assignmentId}
              onAskAi={(context) => void askAi(context)}
              onSelect={(courseId, assignmentId = null) =>
                go({ courseId, assignmentId })
              }
              toast={toast}
              onMessage={showMessage}
            />
          ) : (
            <WeekPage
              state={state}
              header={header}
              onOpenAssignment={openAssignment}
              toast={toast}
              onMessage={showMessage}
            />
          )}
        </div>
        {aiPanel}
      </div>
    </>
  );
}
