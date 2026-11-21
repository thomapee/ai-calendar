import { useAppState } from "./use-app-state";
import { WeekPage } from "./week/WeekPage";

export function App() {
  const { state, notice, dismissNotice } = useAppState();
  if (!state) return null;
  return (
    <WeekPage
      state={state}
      notice={notice}
      onDismissNotice={dismissNotice}
      onSettings={() => {}}
    />
  );
}
